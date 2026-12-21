use std::ops::Range;

use cssparser::{CowRcStr, ParseError, ParserInput, Token};

pub mod error;
pub mod js_bindings;
pub mod output;
mod step;

use output::StyleSheetOutput;
use step::{StepParser, StepToken};

#[derive(Debug, Clone, PartialEq)]
pub struct StyleSheetOptions {
    pub tag_name_prefix: Option<String>,
    pub class_prefix: Option<String>,
    pub class_prefix_sign: Option<String>,
    pub rpx_ratio: f32,
    pub import_sign: Option<String>,
    pub convert_host: bool,
    pub host_is: Option<String>,
}

impl Default for StyleSheetOptions {
    fn default() -> Self {
        Self {
            tag_name_prefix: None,
            class_prefix: None,
            class_prefix_sign: None,
            rpx_ratio: 750.,
            import_sign: None,
            convert_host: false,
            host_is: None,
        }
    }
}

pub struct StyleSheetTransformer {
    options: StyleSheetOptions,
    path: String,
    normal_output: StyleSheetOutput,
    low_priority_output: StyleSheetOutput,
    using_low_priority: bool,
    warnings: Vec<error::ParseError>,
    cur_at_rule_stacks: Vec<String>,
}

impl StyleSheetTransformer {
    pub fn from_css(path: &str, css: &str, options: StyleSheetOptions) -> Self {
        let parser_input = &mut ParserInput::new(css);
        let parser = &mut cssparser::Parser::new(parser_input);
        let mut input = StepParser::wrap(parser);

        // construct this
        let mut this = Self {
            options,
            path: path.to_string(),
            normal_output: StyleSheetOutput::new(path, css),
            low_priority_output: StyleSheetOutput::new(path, css),
            using_low_priority: false,
            warnings: vec![],
            cur_at_rule_stacks: vec![],
        };

        {
            parse_rules(&mut input, &mut this);
        }
        this
    }

    fn add_warning(&mut self, kind: error::ParseErrorKind, location: Range<error::Position>) {
        self.warnings.push(error::ParseError {
            path: self.path.clone(),
            kind,
            location,
        });
    }

    pub fn warnings(&self) -> impl Iterator<Item = &error::ParseError> {
        self.warnings.iter()
    }

    pub fn take_warnings(&mut self) -> Vec<error::ParseError> {
        std::mem::replace(&mut self.warnings, vec![])
    }

    pub fn output(self) -> StyleSheetOutput {
        self.normal_output
    }

    pub fn output_and_low_priority_output(self) -> (StyleSheetOutput, StyleSheetOutput) {
        (self.normal_output, self.low_priority_output)
    }

    fn current_output(&self) -> &StyleSheetOutput {
        if self.using_low_priority {
            &self.low_priority_output
        } else {
            &self.normal_output
        }
    }

    fn current_output_mut(&mut self) -> &mut StyleSheetOutput {
        if self.using_low_priority {
            &mut self.low_priority_output
        } else {
            &mut self.normal_output
        }
    }

    fn append_nested_block(
        &mut self,
        token: StepToken,
        _input: &mut StepParser,
    ) -> StepToken<'static> {
        let close = match &*token {
            Token::CurlyBracketBlock => Token::CloseCurlyBracket,
            Token::SquareBracketBlock => Token::CloseSquareBracket,
            Token::ParenthesisBlock => Token::CloseParenthesis,
            Token::Function(_) => Token::CloseParenthesis,
            _ => unreachable!(),
        };
        let position = token.position;
        self.current_output_mut().append_token(token, None);
        StepToken::wrap(close, position)
    }

    fn append_nested_block_close(&mut self, close: StepToken<'static>, _input: &mut StepParser) {
        self.current_output_mut().append_token(close, None);
    }

    fn write_in_low_priority<R>(
        &mut self,
        input: &mut StepParser,
        f: impl FnOnce(&mut Self, &mut StepParser) -> R,
    ) -> R {
        self.using_low_priority = true;
        for item in self.cur_at_rule_stacks.iter() {
            self.low_priority_output.append_raw(&item);
            self.low_priority_output.append_raw("{");
        }
        let r = f(self, input);
        for _ in self.cur_at_rule_stacks.iter() {
            self.low_priority_output.append_raw("}");
        }
        self.using_low_priority = false;
        r
    }

    fn append_token(&mut self, token: StepToken, _input: &mut StepParser, src: Option<Token>) {
        self.current_output_mut().append_token(token, src)
    }

    fn append_token_space_preserved(
        &mut self,
        token: StepToken,
        _input: &mut StepParser,
        src: Option<Token>,
    ) {
        self.current_output_mut()
            .append_token_space_preserved(token, src)
    }

    fn cur_output_utf8_len(&self) -> usize {
        self.current_output().cur_utf8_len()
    }

    fn get_output_segment(&self, range: std::ops::Range<usize>) -> &str {
        self.current_output().get_output_segment(range)
    }

    fn wrap_at_rule_output<'a, R>(
        &mut self,
        input: &mut StepParser,
        at_rule_str: String,
        f: impl FnOnce(&mut Self, &mut StepParser) -> R,
    ) -> R {
        self.cur_at_rule_stacks.push(at_rule_str);
        let r = f(self, input);
        self.cur_at_rule_stacks.pop();
        r
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SelectorPos {
    None,
    TagName,
    Class,
}

fn write_maybe_class_name(
    input: &mut StepParser,
    ss: &mut StyleSheetTransformer,
    next: &StepToken,
    src: &CowRcStr,
    sel_pos: SelectorPos,
) {
    if sel_pos == SelectorPos::Class {
        if let Some(content) = ss.options.class_prefix_sign.clone() {
            let st = StepToken::wrap(Token::Comment(&content), next.position);
            ss.append_token(st, input, None);
        }
    }
    if sel_pos == SelectorPos::Class && ss.options.class_prefix.is_some() {
        let s = format!("{}--{}", ss.options.class_prefix.as_ref().unwrap(), src);
        let st = StepToken::wrap(Token::Ident(s.as_str().into()), next.position);
        ss.append_token_space_preserved(st, input, Some(Token::Ident(src.clone())));
    } else if sel_pos == SelectorPos::TagName && ss.options.tag_name_prefix.is_some() {
        let s = format!("{}{}", ss.options.tag_name_prefix.as_ref().unwrap(), src);
        let st = StepToken::wrap(Token::Ident(s.as_str().into()), next.position);
        ss.append_token_space_preserved(st, input, Some(Token::Ident(src.clone())));
    } else {
        ss.append_token_space_preserved(next.clone(), input, None);
    }
}

fn write_maybe_rpx_dimension(
    input: &mut StepParser,
    ss: &mut StyleSheetTransformer,
    next: &StepToken,
    has_sign: bool,
    value: f32,
    int_value: Option<i32>,
    unit: &CowRcStr,
) {
    let unit_str: &str = &unit;
    if unit_str == "rpx" {
        let new_value = value * 100. / ss.options.rpx_ratio;
        let new_int_value = if (new_value.round() - new_value).abs() <= f32::EPSILON {
            Some(new_value.round() as i32)
        } else {
            None
        };
        let t = Token::Dimension {
            has_sign,
            value: new_value,
            int_value: new_int_value,
            unit: "vw".into(),
        };
        let st = StepToken::wrap(t, next.position);
        ss.append_token(
            st,
            input,
            Some(Token::Dimension {
                has_sign,
                value,
                unit: unit.clone(),
                int_value,
            }),
        );
    } else {
        let token = Token::Dimension {
            has_sign,
            value,
            unit: unit.clone(),
            int_value,
        };
        let st = StepToken::wrap(token, next.position);
        ss.append_token(st, input, None);
    }
}

fn parse_rules(input: &mut StepParser, ss: &mut StyleSheetTransformer) {
    let mut at_file_start = true;
    while !input.is_exhausted() {
        if !parse_at_rule(input, ss, at_file_start) {
            parse_qualified_rule(input, ss);
        }
        at_file_start = false;
    }
}

fn parse_at_rule(
    input: &mut StepParser,
    ss: &mut StyleSheetTransformer,
    at_file_start: bool,
) -> bool {
    let Ok(peek) = input.peek() else { return false };
    if let Token::AtKeyword(x) = &*peek {
        input.next().ok();
        let at_keyword: &str = &x;
        if at_keyword == "import" && ss.options.import_sign.is_some() {
            // process at-import if needed
            let import_sign = ss.options.import_sign.clone().unwrap();
            let start_pos = input.position();
            if !at_file_start {
                ss.add_warning(
                    error::ParseErrorKind::IllegalImportPosition,
                    start_pos..start_pos,
                );
            }
            let r = input.try_parse::<_, _, ParseError<()>>(|input| {
                let rel_path = input.expect_string_cloned()?;
                let mut close_stack = vec![];
                let mut has_media = false;
                while let Ok(peek) = input.peek() {
                    match &*peek {
                        Token::Function(x) => {
                            let xs: &str = &x;
                            if !matches!(xs, "layer" | "supports") {
                                ss.add_warning(
                                    error::ParseErrorKind::UnexpectedCharacter,
                                    peek.position..peek.position,
                                );
                                break;
                            }
                            input.next().ok();
                            let st = StepToken::wrap(Token::AtKeyword(x.clone()), peek.position);
                            ss.append_token(st, input, Some(peek.token.clone()));
                            match xs {
                                "layer" => {
                                    convert_class_names_and_rpx_in_block(input, ss);
                                }
                                "supports" => {
                                    let st =
                                        StepToken::wrap(Token::ParenthesisBlock, peek.position);
                                    let close = ss.append_nested_block(st, input);
                                    convert_class_names_and_rpx_in_block(input, ss);
                                    ss.append_nested_block_close(close, input);
                                }
                                _ => unreachable!(),
                            }
                            let st = StepToken::wrap(Token::CurlyBracketBlock, peek.position);
                            let close = ss.append_nested_block(st, input);
                            close_stack.push(close);
                        }
                        Token::Ident(_) | Token::ParenthesisBlock => {
                            has_media = true;
                            break;
                        }
                        Token::Semicolon => {
                            input.next().ok();
                            break;
                        }
                        _ => {
                            ss.add_warning(
                                error::ParseErrorKind::UnexpectedCharacter,
                                peek.position..peek.position,
                            );
                            return Err(input.new_error_for_next_token());
                        }
                    }
                }
                let pos = input.position();
                if has_media {
                    let st = StepToken::wrap(Token::AtKeyword("media".into()), start_pos);
                    ss.append_token(st, input, None);
                    while let Ok(next) = input.next() {
                        match &*next {
                            Token::CurlyBracketBlock => {
                                ss.add_warning(
                                    error::ParseErrorKind::UnexpectedCharacter,
                                    pos..pos,
                                );
                                return Err(input.new_error_for_next_token());
                            }
                            Token::SquareBracketBlock
                            | Token::ParenthesisBlock
                            | Token::Function(_) => {
                                let close = ss.append_nested_block(next, input);
                                convert_class_names_and_rpx_in_block(input, ss);
                                ss.append_nested_block_close(close, input);
                            }
                            Token::Semicolon => {
                                break;
                            }
                            _ => {
                                ss.append_token(next, input, None);
                            }
                        }
                    }
                    let st = StepToken::wrap(Token::CurlyBracketBlock, start_pos);
                    let close = ss.append_nested_block(st, input);
                    close_stack.push(close);
                }
                let comment = format!("{} {}", import_sign, urlencoding::encode(&rel_path));
                let st = StepToken::wrap(Token::Comment(comment.as_str()), start_pos);
                ss.append_token(st, input, None);
                while let Some(close) = close_stack.pop() {
                    ss.append_nested_block_close(close, input);
                }
                Ok(())
            });
            if r.is_err() {
                while let Ok(x) = input.next() {
                    match &*x {
                        Token::CurlyBracketBlock | Token::Semicolon => break,
                        _ => {}
                    }
                }
            }
        } else {
            // process other at-rules
            let st = StepToken::wrap(Token::AtKeyword(x.clone()), peek.position);
            let output_index = ss.cur_output_utf8_len();
            ss.append_token(st, input, None);
            let x: &str = &x;
            let contain_rule_list = matches!(x, "media" | "supports" | "document");
            loop {
                let r = input.try_parse::<_, _, ParseError<()>>(|input| {
                    let next = input.next()?;
                    match next.token.clone() {
                        Token::CurlyBracketBlock => {
                            let at_rule_str = ss
                                .get_output_segment(output_index..ss.cur_output_utf8_len())
                                .to_string();
                            ss.wrap_at_rule_output(input, at_rule_str, |ss, input| {
                                let close = ss.append_nested_block(next, input);
                                if contain_rule_list {
                                    input
                                        .parse_nested_block::<_, (), ()>(|nested_input| {
                                            let input = &mut StepParser::wrap(nested_input);
                                            parse_rules(input, ss);
                                            Ok(())
                                        })
                                        .ok();
                                } else {
                                    convert_rpx_in_block(input, ss, None);
                                }
                                ss.append_nested_block_close(close, input);
                            });
                            return Ok(false);
                        }
                        Token::SquareBracketBlock
                        | Token::ParenthesisBlock
                        | Token::Function(_) => {
                            let close = ss.append_nested_block(next, input);
                            convert_class_names_and_rpx_in_block(input, ss);
                            ss.append_nested_block_close(close, input);
                        }
                        Token::Semicolon => {
                            ss.append_token(next, input, None);
                            return Ok(false);
                        }
                        _ => {
                            ss.append_token(next, input, None);
                        }
                    }
                    Ok(true)
                });
                match r {
                    Ok(cont) => {
                        if !cont {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        }
        true
    } else {
        false
    }
}

fn parse_qualified_rule(input: &mut StepParser, ss: &mut StyleSheetTransformer) {
    let mut has_whitespace = false;
    input.skip_whitespace();

    // test `:host` selector
    if ss.options.convert_host {
        let r = input.try_parse::<_, _, ParseError<()>>(|input| {
            input.expect_colon()?;
            let Ok(next) = input.next() else {
                return Ok(());
            };
            let mut invalid = match &*next {
                Token::Ident(x) if x.as_bytes() == b"host" => None,
                Token::Function(x) if x.as_bytes() == b"host" => Some(input.position()),
                _ => return Err(input.new_custom_error(())),
            };
            let next = loop {
                let Ok(next) = input.next() else {
                    return Ok(());
                };
                if *next != Token::CurlyBracketBlock {
                    if invalid.is_none() {
                        invalid = Some(input.position());
                    }
                } else {
                    break next;
                }
            };
            if let Some(pos) = invalid {
                ss.add_warning(error::ParseErrorKind::HostSelectorCombination, pos..pos);
            } else {
                ss.write_in_low_priority(input, |ss, input| {
                    let write_attr_selector =
                        |ss: &mut StyleSheetTransformer,
                         input: &mut StepParser,
                         name: &str,
                         value: &str| {
                            ss.append_token(
                                StepToken::wrap_at(Token::SquareBracketBlock, &next),
                                input,
                                None,
                            );
                            ss.append_token(
                                StepToken::wrap_at(Token::Ident(name.into()), &next),
                                input,
                                None,
                            );
                            ss.append_token(
                                StepToken::wrap_at(Token::Delim('='), &next),
                                input,
                                None,
                            );
                            let quoted_value = Token::QuotedString(value.into());
                            ss.append_token(StepToken::wrap_at(quoted_value, &next), input, None);
                            ss.append_token(
                                StepToken::wrap_at(Token::CloseSquareBracket, &next),
                                input,
                                None,
                            );
                        };
                    let p = ss.options.class_prefix.clone().unwrap_or_default();
                    write_attr_selector(ss, input, "wx-host", &p);
                    if let Some(host_is) = ss.options.host_is.clone() {
                        ss.append_token(StepToken::wrap_at(Token::Comma, &next), input, None);
                        write_attr_selector(ss, input, "is", &host_is);
                    }
                    let close = ss.append_nested_block(next, input);
                    convert_rpx_in_block(input, ss, None);
                    ss.append_nested_block_close(close, input);
                });
            }
            Ok(())
        });
        if r.is_ok() {
            return;
        }
    }

    // convert selectors
    let mut sel_pos = SelectorPos::TagName;
    loop {
        let r = input.try_parse::<_, _, ParseError<()>>(|input| {
            let next = input.next_including_whitespace()?;
            match &*next {
                Token::CurlyBracketBlock | Token::WhiteSpace(_) => {}
                _ => {
                    if has_whitespace {
                        let st = StepToken::wrap(Token::WhiteSpace(" "), next.position);
                        ss.append_token_space_preserved(st, input, None);
                    }
                }
            }
            has_whitespace = false;
            match &*next {
                Token::CurlyBracketBlock => {
                    let close = ss.append_nested_block(next, input);
                    convert_rpx_in_block(input, ss, None);
                    ss.append_nested_block_close(close, input);
                    return Ok(false);
                }
                Token::SquareBracketBlock | Token::ParenthesisBlock | Token::Function(_) => {
                    let close = ss.append_nested_block(next, input);
                    convert_class_names_and_rpx_in_block(input, ss);
                    ss.append_nested_block_close(close, input);
                    sel_pos = SelectorPos::None;
                }
                Token::Delim('.') => {
                    ss.append_token_space_preserved(next, input, None);
                    sel_pos = SelectorPos::Class;
                }
                Token::Ident(src) => {
                    write_maybe_class_name(input, ss, &next, src, sel_pos);
                    sel_pos = SelectorPos::None;
                }
                Token::WhiteSpace(_) => {
                    has_whitespace = true;
                    if sel_pos != SelectorPos::TagName {
                        sel_pos = SelectorPos::None;
                    }
                }
                Token::Comma => {
                    ss.append_token_space_preserved(next.clone(), input, None);
                    sel_pos = SelectorPos::TagName;
                }
                _ => {
                    ss.append_token_space_preserved(next.clone(), input, None);
                    sel_pos = SelectorPos::None;
                }
            }
            Ok(true)
        });
        match r {
            Ok(cont) => {
                if !cont {
                    break;
                }
            }
            Err(_) => break,
        }
    }
}

fn convert_class_names_and_rpx_in_block(input: &mut StepParser, ss: &mut StyleSheetTransformer) {
    input
        .parse_nested_block::<_, (), ()>(|nested_input| {
            let input = &mut StepParser::wrap(nested_input);
            let mut sel_pos = SelectorPos::None;
            let mut has_whitespace = false;
            input.skip_whitespace();
            loop {
                let next = input.next_including_whitespace()?;
                match &*next {
                    Token::CurlyBracketBlock | Token::WhiteSpace(_) => {}
                    _ => {
                        if has_whitespace {
                            let st = StepToken::wrap(Token::WhiteSpace(" "), next.position);
                            ss.append_token_space_preserved(st, input, None);
                        }
                    }
                }
                has_whitespace = false;
                match &*next {
                    Token::CurlyBracketBlock
                    | Token::SquareBracketBlock
                    | Token::ParenthesisBlock => {
                        let close = ss.append_nested_block(next, input);
                        convert_class_names_and_rpx_in_block(input, ss);
                        ss.append_nested_block_close(close, input);
                        sel_pos = SelectorPos::None;
                    }
                    Token::Function(func) => {
                        let func: &str = func;
                        let config = if is_math_function(func) {
                            Some(ConvertOptions { in_calc: true })
                        } else {
                            None
                        };
                        let close = ss.append_nested_block(next.clone(), input);
                        convert_rpx_in_block(input, ss, config);
                        ss.append_nested_block_close(close, input);
                        sel_pos = SelectorPos::None;
                    }
                    Token::Delim('.') => {
                        ss.append_token(next, input, None);
                        sel_pos = SelectorPos::Class;
                    }
                    Token::Ident(src) => {
                        write_maybe_class_name(input, ss, &next, src, sel_pos);
                        sel_pos = SelectorPos::None;
                    }
                    Token::Dimension {
                        has_sign,
                        value,
                        unit,
                        int_value,
                    } => {
                        write_maybe_rpx_dimension(
                            input, ss, &next, *has_sign, *value, *int_value, unit,
                        );
                        sel_pos = SelectorPos::None;
                    }
                    Token::WhiteSpace(_) => {
                        has_whitespace = true;
                        sel_pos = SelectorPos::None;
                    }
                    _ => {
                        ss.append_token(next, input, None);
                        sel_pos = SelectorPos::None;
                    }
                }
            }
        })
        .ok();
}

struct ConvertOptions {
    in_calc: bool,
}

fn is_math_function(func: &str) -> bool {
    func.eq_ignore_ascii_case("calc")
        || func.eq_ignore_ascii_case("min")
        || func.eq_ignore_ascii_case("max")
        || func.eq_ignore_ascii_case("clamp")
}

fn convert_rpx_in_block(
    input: &mut StepParser,
    ss: &mut StyleSheetTransformer,
    convert_options: Option<ConvertOptions>,
) {
    let mut skip_whitespace = true;
    let mut in_calc = false;
    if let Some(options) = convert_options {
        if options.in_calc {
            skip_whitespace = false;
            in_calc = true;
        }
    }
    input
        .parse_nested_block::<_, (), ()>(|nested_input| {
            let input = &mut StepParser::wrap(nested_input);
            let mut prev_token: Option<StepToken> = None;
            loop {
                let next = if skip_whitespace {
                    input.next()?
                } else {
                    input.next_including_whitespace()?
                };
                match &*next {
                    Token::ParenthesisBlock => {
                        let close = ss.append_nested_block(next.clone(), input);
                        let config = if in_calc {
                            Some(ConvertOptions { in_calc: true })
                        } else {
                            None
                        };
                        convert_rpx_in_block(input, ss, config);
                        ss.append_nested_block_close(close, input);
                    }
                    Token::CurlyBracketBlock | Token::SquareBracketBlock => {
                        let close = ss.append_nested_block(next.clone(), input);
                        convert_rpx_in_block(input, ss, None);
                        ss.append_nested_block_close(close, input);
                    }
                    Token::Function(func) => {
                        let func: &str = func;
                        let config = if is_math_function(func) {
                            Some(ConvertOptions { in_calc: true })
                        } else {
                            None
                        };
                        let close = ss.append_nested_block(next.clone(), input);
                        convert_rpx_in_block(input, ss, config);
                        ss.append_nested_block_close(close, input);
                    }
                    Token::Dimension {
                        has_sign,
                        value,
                        unit,
                        int_value,
                    } => {
                        write_maybe_rpx_dimension(
                            input, ss, &next, *has_sign, *value, *int_value, unit,
                        );
                    }
                    Token::WhiteSpace(_) => {
                        let mut skip = true;
                        if in_calc {
                            // In calc(), the + and - operators must be surrounded by whitespace.
                            // match next token
                            let _ = input.try_parse::<_, (), ()>(|input| {
                                let next_token =
                                    input.next_including_whitespace().map_err(|_| ())?;
                                match &*next_token {
                                    Token::Delim(c) if *c == '+' || *c == '-' => {
                                        skip = false;
                                    }
                                    _ => {}
                                }
                                Err(())
                            });
                            // match prev token
                            if let Some(prev_token) = prev_token {
                                match &*prev_token {
                                    Token::Delim(c) if *c == '+' || *c == '-' => {
                                        skip = false;
                                    }
                                    _ => {}
                                }
                            }
                        }
                        if !skip {
                            let st = StepToken::wrap(Token::WhiteSpace(" "), next.position);
                            ss.append_token(st, input, None);
                        }
                    }
                    _ => {
                        ss.append_token(next.clone(), input, None);
                    }
                }
                prev_token = Some(next);
            }
        })
        .ok();
}

#[cfg(test)]
mod test {
    use sourcemap::SourceMap;

    use super::*;

    #[test]
    fn remove_comments() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#" /* test */ .a { } "#,
            StyleSheetOptions {
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        let mut sm = Vec::new();
        output.write_source_map(&mut sm).unwrap();
        assert_eq!(std::str::from_utf8(&s).unwrap(), ".a{}");
    }

    #[test]
    fn add_tag_name_prefix() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                a[t], b,c {
                    key: v;
                }
            "#,
            StyleSheetOptions {
                tag_name_prefix: Some("wx-".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        let mut sm = Vec::new();
        output.write_source_map(&mut sm).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            "wx-a[t], wx-b,wx-c{key:v;}"
        );
    }

    #[test]
    fn add_class_prefix() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                #a.b   [g] .c.d g:e(.f) {
                    key: .v f(.c) d.e;
                }
            "#,
            StyleSheetOptions {
                class_prefix: Some("p".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        let mut sm = Vec::new();
        output.write_source_map(&mut sm).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            "#a.p--b [g] .p--c.p--d g:e(.p--f){key:.v f(.c)d.e;}"
        );
    }

    #[test]
    fn allow_class_prefix_sign() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                .a g:e(.f) {}
            "#,
            StyleSheetOptions {
                class_prefix: None,
                class_prefix_sign: Some("TEST".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        let mut sm = Vec::new();
        output.write_source_map(&mut sm).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            "./*TEST*/a g:e(./*TEST*/f){}"
        );
    }

    #[test]
    fn allow_class_prefix_sign_before_prefix() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                .a {}
            "#,
            StyleSheetOptions {
                class_prefix: Some("p".into()),
                class_prefix_sign: Some("TEST".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        let mut sm = Vec::new();
        output.write_source_map(&mut sm).unwrap();
        assert_eq!(std::str::from_utf8(&s).unwrap(), "./*TEST*/p--a{}");
    }

    #[test]
    fn transform_rpx() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                #a.b[1rpx]  (7.5rpx){
                    key: 7.5rpx f(7.5rpx);
                }
            "#,
            StyleSheetOptions {
                class_prefix: Some("p".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            "#a.p--b[0.133333vw] (1vw){key:1vw f(1vw);}"
        );
    }

    #[test]
    fn transform_rpx_in_simple_at_rules() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                @a 75rpx;
                .b {}
                @c (75rpx .d) { 75rpx .e }
                .f {}
            "#,
            StyleSheetOptions {
                class_prefix: Some("p".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            "@a 75rpx;.p--b{}@c(10vw .p--d){10vw.e}.p--f{}"
        );
    }

    #[test]
    fn rules_in_at_media() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                @media (width: 1rpx) {
                    .b [2rpx] {
                        key: 3rpx .a;
                    }
                }
            "#,
            StyleSheetOptions {
                class_prefix: Some("p".into()),
                rpx_ratio: 10.,
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            "@media(width: 10vw){.p--b [20vw]{key:30vw.a;}}"
        );
    }

    #[test]
    fn host_select() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                :host {
                    color: red;
                }
            "#,
            StyleSheetOptions {
                class_prefix: Some("ABC".into()),
                convert_host: true,
                ..Default::default()
            },
        );
        let (output, lp) = trans.output_and_low_priority_output();
        let mut s = Vec::new();
        output.write(&mut s).unwrap();
        assert!(std::str::from_utf8(&s).unwrap().is_empty());
        let mut s = Vec::new();
        lp.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            r#"[wx-host="ABC"]{color:red;}"#
        );
    }

    #[test]
    fn illegal_host_combination() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                :host(.a) {
                    color: red;
                }
                :host .a {
                    color: red;
                }
                .a { color: green }
            "#,
            StyleSheetOptions {
                convert_host: true,
                ..Default::default()
            },
        );
        assert_eq!(
            trans.warnings().map(|x| x.kind.clone()).collect::<Vec<_>>(),
            [
                error::ParseErrorKind::HostSelectorCombination,
                error::ParseErrorKind::HostSelectorCombination
            ],
        );
        let (output, lp) = trans.output_and_low_priority_output();
        let mut s = Vec::new();
        output.write(&mut s).unwrap();
        assert_eq!(std::str::from_utf8(&s).unwrap(), r#".a{color:green}"#);
        let mut s = Vec::new();
        lp.write(&mut s).unwrap();
        assert_eq!(std::str::from_utf8(&s).unwrap(), r#""#);
    }

    #[test]
    fn host_select_inside_at_rules() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                @media (width: 1px) {
                    @supports (color: red) {
                        .a {
                            color: red;
                        }
                        :host {
                            color: pink;
                        }
                        .b {
                            color: green;
                        }
                    }
                }
            "#,
            StyleSheetOptions {
                class_prefix: None,
                convert_host: true,
                host_is: Some("IS".into()),
                ..Default::default()
            },
        );
        let (output, lp) = trans.output_and_low_priority_output();
        let mut s = Vec::new();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            r#"@media(width: 1px){@supports(color: red){.a{color:red;}.b{color:green;}}}"#
        );
        let mut s = Vec::new();
        lp.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            r#"@media(width: 1px){@supports(color: red){[wx-host=""],[is="IS"]{color:pink;}}}"#
        );
    }

    #[test]
    fn import_sign_urlencoded() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                @import './a\\b*?'
            "#,
            StyleSheetOptions {
                import_sign: Some("TEST".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            r#"/*TEST .%2Fa%5Cb%2A%3F*/"#
        );
    }

    #[test]
    fn import_sign_with_media_queries() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                @import './a' (min-width: 10px);
                .a { }
            "#,
            StyleSheetOptions {
                import_sign: Some("TEST".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            r#"@media(min-width: 10px){/*TEST .%2Fa*/}.a{}"#
        );
    }

    #[test]
    fn import_sign_with_supports() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                @import './a' layer(a) supports(color: red) print and (min-width: 10px);
            "#,
            StyleSheetOptions {
                import_sign: Some("TEST".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            r#"@layer a{@supports(color: red){@media print and (min-width: 10px){/*TEST .%2Fa*/}}}"#
        );
    }

    #[test]
    fn import_sign_not_at_top() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                .a {}
                @import './a';
            "#,
            StyleSheetOptions {
                import_sign: Some("TEST".into()),
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        assert_eq!(
            trans.warnings().map(|x| x.kind.clone()).collect::<Vec<_>>(),
            [error::ParseErrorKind::IllegalImportPosition],
        );
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(std::str::from_utf8(&s).unwrap(), r#".a{}/*TEST .%2Fa*/"#);
    }

    #[test]
    fn minify_calc() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                .a {
                    margin: 10px 20rpx 30px calc(10px + 20px / 2);
                    padding: calc(10rpx  *  2  +  30px);
                }
            "#,
            StyleSheetOptions {
                class_prefix: Some("p".into()),
                rpx_ratio: 10.,
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            ".p--a{margin:10px 200vw 30px calc(10px + 20px/2);padding:calc(100vw*2 + 30px);}"
        );
    }

    #[test]
    fn minify_calc_nested_parens_and_math_functions() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#"
                .a {
                    max-width: calc((var(--a, 2rpx) + var(--b, 1rpx)) * var(--n, 2) - var(--b, 1rpx));
                    transform: translateX(calc(-1 * (var(--a, 2rpx) + var(--b, 1rpx))));
                    width: calc((100% - 20px) / 2);
                    min-width: min(10px + 20px, (50% - 10px));
                    height: max((10px + 20px), 0px);
                    font-size: clamp(12px, (2vw + 4px), 24px);
                }
            "#,
            StyleSheetOptions {
                class_prefix: Some("p".into()),
                rpx_ratio: 10.,
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            concat!(
                ".p--a{",
                "max-width:calc((var(--a,20vw) + var(--b,10vw))*var(--n,2) - var(--b,10vw));",
                "transform:translateX(calc(-1*(var(--a,20vw) + var(--b,10vw))));",
                "width:calc((100% - 20px)/2);",
                "min-width:min(10px + 20px,(50% - 10px));",
                "height:max((10px + 20px),0px);",
                "font-size:clamp(12px,(2vw + 4px),24px);",
                "}"
            )
        );
    }

    #[test]
    fn minify_calc_source_map() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#" .a { padding: calc(10rpx  *  2  +  30px); } "#,
            StyleSheetOptions {
                class_prefix: Some("p".into()),
                rpx_ratio: 10.,
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(
            std::str::from_utf8(&s).unwrap(),
            ".p--a{padding:calc(100vw*2 + 30px);}"
        );
        let mut sm = Vec::new();
        output.write_source_map(&mut sm).unwrap();
        let sm: &[u8] = &sm;
        let source_map = SourceMap::from_reader(sm).unwrap();
        {
            let token = source_map.lookup_token(0, 0).unwrap();
            assert_eq!(token.get_name(), None);
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 1);
        }
        {
            let token = source_map.lookup_token(0, 1).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 2);
        }
        {
            let token = source_map.lookup_token(0, 5).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 4);
        }
        {
            let token = source_map.lookup_token(0, 6).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 6);
        }
        {
            let token = source_map.lookup_token(0, 14).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 15);
        }
        {
            let token = source_map.lookup_token(0, 19).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 20);
        }
        {
            let token = source_map.lookup_token(0, 24).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 27);
        }
        {
            let token = source_map.lookup_token(0, 27).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 33);
        }
        {
            let token = source_map.lookup_token(0, 29).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 36);
        }
    }

    #[test]
    fn source_map() {
        let trans = StyleSheetTransformer::from_css(
            "",
            r#" .a { width: 1rpx } "#,
            StyleSheetOptions {
                class_prefix: Some("p".into()),
                rpx_ratio: 10.,
                ..Default::default()
            },
        );
        let mut s = Vec::new();
        let output = trans.output();
        output.write(&mut s).unwrap();
        assert_eq!(std::str::from_utf8(&s).unwrap(), ".p--a{width:10vw}");
        let mut sm = Vec::new();
        output.write_source_map(&mut sm).unwrap();
        let sm: &[u8] = &sm;
        let source_map = SourceMap::from_reader(sm).unwrap();
        {
            let token = source_map.lookup_token(0, 0).unwrap();
            assert_eq!(token.get_name(), None);
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 1);
        }
        {
            let token = source_map.lookup_token(0, 1).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 2);
        }
        {
            let token = source_map.lookup_token(0, 5).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 4);
        }
        {
            let token = source_map.lookup_token(0, 6).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 6);
        }
        {
            let token = source_map.lookup_token(0, 12).unwrap();
            assert_eq!(token.get_src_line(), 0);
            assert_eq!(token.get_src_col(), 13);
        }
    }
}
