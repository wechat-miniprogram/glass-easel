/* eslint-disable class-methods-use-this */
/* global window, document */

import { type Element as GlassEaselElement } from '../element'
import { type Node as GlassEaselNode } from '../node'
import { Event as GlassEaselEvent, EventBubbleStatus, MutLevel, type EventOptions } from '../event'
import { safeCallback } from '../func_arr'
import { triggerWarning } from '../warning'
import { type Context, type Element } from './domlike_backend_protocol'
import {
  BackendMode,
  type IntersectionStatus,
  type MediaQueryStatus,
  type Observer,
} from './shared'
import * as shared from './shared'

const DELEGATE_EVENTS = [
  'touchstart',
  'touchmove',
  'touchend',
  'touchcancel',
  'mousedown',
  'mousemove',
  'mouseout',
  'mouseover',
  'mouseup',
  'mouseenter',
  'mouseleave',
  'click',
]

const ALL_PSEUDO_TYPES = ['before', 'after']

export class CurrentWindowBackendContext implements Context {
  mode: BackendMode.Domlike = BackendMode.Domlike
  document = document as unknown as {
    createElement(tagName: string): Element
    createTextNode(content: string): Element
    createDocumentFragment(): Element
  }
  /* @internal */
  private _$styleSheets: (HTMLElement | undefined)[] = []
  /* @internal */
  private _$styleSheetRegistry = Object.create(null) as { [path: string]: string }
  /* @internal */
  private _$delegatedEventListeners = Object.create(null) as Record<string, true>
  /* @internal */
  private _$elementEventListeners = new WeakMap<Element, Record<string, true>>()
  /* @internal */
  private _$elementCaptureEventListeners = new WeakMap<Element, Record<string, true>>()
  /* @internal */
  private _$triggedEvents = new WeakSet<Event>()
  /* @internal */
  private _$possibleTaps = Object.create(null) as {
    [id: number]: {
      x: number
      y: number
      target: Element | null
      startEvent: Event
      suppressTap: boolean
      timer: ReturnType<typeof setTimeout> | null
    }
  }
  /* @internal */
  private _$eventListener?: (
    element: GlassEaselElement,
    type: string,
    detail: any,
    options: EventOptions,
    target: Element,
  ) => EventBubbleStatus | void

  destroy() {
    /* empty */
  }

  getWindowWidth(): number {
    return document.documentElement.clientWidth
  }

  getWindowHeight(): number {
    return document.documentElement.clientHeight
  }

  getDevicePixelRatio(): number {
    return window.devicePixelRatio
  }

  getTheme(): string {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }

  registerStyleSheetContent(path: string, content: unknown): void {
    this._$styleSheetRegistry[path] = String(content)
  }

  appendStyleSheetPath(path: string, styleScope?: number): number {
    const styleText = this._$styleSheetRegistry[path]
    if (styleText === undefined) throw new Error(`No style sheet registry "${path}"`)
    if (styleText === '') {
      const id = this._$styleSheets.length
      this._$styleSheets.push(undefined)
      return id
    }
    const s = document.createElement('style')
    s.type = 'text/css'
    s.innerHTML = styleText
    if (styleScope !== undefined) s.setAttribute('wx-style-scope', String(styleScope))
    document.head.appendChild(s)
    const id = this._$styleSheets.length
    this._$styleSheets.push(s)
    return id
  }

  disableStyleSheet(index: number) {
    const ss = this._$styleSheets[index]
    if (ss) document.head.removeChild(ss)
  }

  render(cb: (err: Error | null) => void) {
    window.requestAnimationFrame(() => {
      safeCallback('Render Callback', cb, this, [null])
    })
  }

  getRootNode(): Element {
    return document.body as unknown as Element
  }

  associateValue(element: Element, value: GlassEaselElement): void {
    element.__wxElement = value
  }

  onEvent(
    listener: (
      element: GlassEaselElement,
      type: string,
      detail: any,
      options: EventOptions,
      target: Element,
    ) => EventBubbleStatus | void,
  ) {
    if (!this._$eventListener) {
      this._$initEvent()
    }
    this._$eventListener = listener
  }

  /* @internal */
  private _$getEventDetail(ev: Event) {
    const detail: { [key: string]: unknown } = {}
    let e: Event = ev
    while (Object.getPrototypeOf(e) !== Event.prototype) {
      const keys = Object.keys(e)
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i]!
        if (typeof (ev as unknown as { [key: string]: unknown })[key] === 'function') continue
        detail[key] = (ev as unknown as { [key: string]: unknown })[key]
      }
      e = Object.getPrototypeOf(e) as Event
    }
    return detail
  }

  /* @internal */
  private _$trigger(
    ev: Event,
    type: string,
    detail: unknown,
    bubbles: boolean,
    composed: boolean,
    targetOverride?: Element | null,
  ): boolean {
    if (!this._$eventListener) return false

    const target = targetOverride ?? (ev.target as unknown as Element | null)
    if (!target) return false
    let t: Element | null = target
    while (t && !t.__wxElement) t = t.parentNode
    if (!t) return false

    const options: EventOptions = {
      originalEvent: ev,
      bubbles,
      composed,
      capturePhase: true,
    }
    let bubbleStatus: EventBubbleStatus | void
    let hasListener = false
    if (this._$eventListener === GlassEaselEvent.triggerBackendEvent) {
      const geEvent = new GlassEaselEvent(type, detail, options)
      bubbleStatus = GlassEaselEvent.dispatchExternalEvent(t.__wxElement!, target, geEvent)
      hasListener = geEvent.hasListener()
    } else {
      bubbleStatus = this._$eventListener(t.__wxElement!, type, detail, options, target)
      hasListener = true
    }
    if (bubbleStatus === EventBubbleStatus.NoDefault) {
      ev.preventDefault()
    }
    return hasListener
  }

  protected _$cancelTap(id?: number) {
    const possibleTaps = this._$possibleTaps
    if (id !== undefined) {
      const entry = possibleTaps[id]
      if (entry) {
        if (entry.timer !== null) {
          clearTimeout(entry.timer)
          entry.timer = null
        }
        delete possibleTaps[id]
      }
      return
    }
    const keys = Object.keys(possibleTaps)
    for (let i = 0; i < keys.length; i += 1) {
      const key = Number(keys[i])
      const entry = possibleTaps[key]
      if (entry) {
        if (entry.timer !== null) {
          clearTimeout(entry.timer)
          entry.timer = null
        }
        delete possibleTaps[key]
      }
    }
  }

  protected _$initEvent() {
    const TAP_DIST = 10
    const LONGPRESS_DELAY = 350

    const possibleTaps = this._$possibleTaps
    const SIMULATED_MOUSE_ID = -1
    let disableMouseEvents = false

    const clearTimer = (entry: { timer: ReturnType<typeof setTimeout> | null }) => {
      if (entry.timer !== null) {
        clearTimeout(entry.timer)
        // eslint-disable-next-line no-param-reassign
        entry.timer = null
      }
    }

    const cancelAllLongPressTimers = () => {
      const keys = Object.keys(possibleTaps)
      for (let i = 0; i < keys.length; i += 1) {
        const entry = possibleTaps[Number(keys[i])]
        if (entry) clearTimer(entry)
      }
    }

    const handleTapStart = (
      ev: Event,
      t: { identifier: number; clientX: number; clientY: number },
      allowLongPress: boolean,
    ) => {
      const id = t.identifier
      const prev = possibleTaps[id]
      if (prev) clearTimer(prev)

      const entry = {
        x: t.clientX,
        y: t.clientY,
        target: (ev.target as unknown as Element | null) ?? null,
        startEvent: ev,
        suppressTap: false,
        timer: null as ReturnType<typeof setTimeout> | null,
      }
      possibleTaps[id] = entry

      if (allowLongPress) {
        entry.timer = setTimeout(() => {
          entry.timer = null
          if (possibleTaps[id] !== entry) return
          const detail = { x: entry.x, y: entry.y }
          const lpHandled = this._$trigger(
            entry.startEvent,
            'longpress',
            detail,
            true,
            true,
            entry.target,
          )
          const ltHandled = this._$trigger(
            entry.startEvent,
            'longtap',
            detail,
            true,
            true,
            entry.target,
          )
          if (lpHandled || ltHandled) {
            entry.suppressTap = true
          }
        }, LONGPRESS_DELAY)
      }
    }

    const handleTapMove = (
      ev: Event,
      t: { identifier: number; clientX: number; clientY: number },
    ) => {
      const id = t.identifier
      const u = possibleTaps[id]
      if (u) {
        if (Math.abs(u.x - t.clientX) > TAP_DIST || Math.abs(u.y - t.clientY) > TAP_DIST) {
          clearTimer(u)
          delete possibleTaps[id]
          this._$trigger(ev, 'canceltap', { x: u.x, y: u.y }, true, true)
        }
      }
    }

    const handleTapEnd = (
      ev: Event,
      t: { identifier: number; clientX: number; clientY: number },
    ) => {
      const id = t.identifier
      const u = possibleTaps[id]
      if (u) {
        clearTimer(u)
        delete possibleTaps[id]
        if (
          u.suppressTap ||
          Math.abs(u.x - t.clientX) > TAP_DIST ||
          Math.abs(u.y - t.clientY) > TAP_DIST
        ) {
          this._$trigger(ev, 'canceltap', { x: u.x, y: u.y }, true, true)
        } else {
          this._$trigger(ev, 'tap', { x: u.x, y: u.y }, true, true)
        }
      }
    }

    const handleTapCancel = (
      ev: Event,
      t: { identifier: number; clientX: number; clientY: number },
    ) => {
      const id = t.identifier
      const u = possibleTaps[id]
      if (u) {
        clearTimer(u)
        delete possibleTaps[id]
        this._$trigger(ev, 'canceltap', { x: u.x, y: u.y }, true, true)
      }
    }

    const handleTouchStart = (ev: TouchEvent) => {
      disableMouseEvents = true
      const changedTouches = ev.changedTouches
      const totalTouches = ev.touches ? ev.touches.length : changedTouches.length
      const isMultiTouch = totalTouches > 1 || Object.keys(possibleTaps).length > 0
      if (isMultiTouch) {
        cancelAllLongPressTimers()
      }
      for (let i = 0; i < changedTouches.length; i += 1) {
        handleTapStart(ev, changedTouches[i]!, !isMultiTouch && totalTouches === 1)
      }
    }

    const handleTouchMove = (ev: TouchEvent) => {
      const changedTouches = ev.changedTouches
      for (let i = 0; i < changedTouches.length; i += 1) {
        handleTapMove(ev, changedTouches[i]!)
      }
    }

    const handleTouchEnd = (ev: TouchEvent) => {
      const changedTouches = ev.changedTouches
      for (let i = 0; i < changedTouches.length; i += 1) {
        handleTapEnd(ev, changedTouches[i]!)
      }
    }

    const handleTouchCancel = (ev: TouchEvent) => {
      const changedTouches = ev.changedTouches
      for (let i = 0; i < changedTouches.length; i += 1) {
        handleTapCancel(ev, changedTouches[i]!)
      }
    }

    const handleMouseDown = (ev: MouseEvent) => {
      if (disableMouseEvents) return
      handleTapStart(
        ev,
        {
          identifier: SIMULATED_MOUSE_ID,
          clientX: ev.clientX,
          clientY: ev.clientY,
        },
        true,
      )
    }

    const handleMouseOver = (ev: MouseEvent) => {
      if (disableMouseEvents) return
      handleTapMove(ev, {
        identifier: SIMULATED_MOUSE_ID,
        clientX: ev.clientX,
        clientY: ev.clientY,
      })
    }

    const handleMouseUp = (ev: MouseEvent) => {
      if (disableMouseEvents) return
      handleTapEnd(ev, {
        identifier: SIMULATED_MOUSE_ID,
        clientX: ev.clientX,
        clientY: ev.clientY,
      })
    }

    document.body.addEventListener('touchstart', handleTouchStart, { capture: true })
    document.body.addEventListener('touchmove', handleTouchMove, { capture: true })
    document.body.addEventListener('touchend', handleTouchEnd)
    document.body.addEventListener('touchcancel', handleTouchCancel)
    document.body.addEventListener('mousedown', handleMouseDown, { capture: true })
    document.body.addEventListener('mousemove', handleMouseOver, { capture: true })
    document.body.addEventListener('mouseup', handleMouseUp, { capture: true })
  }

  setListenerStats(element: Element, type: string, capture: boolean, mutLevel: MutLevel): void {
    // for non-passive events,
    // the default-prevented status can also be found in `EventBubbleStatus` ,
    // so there is nothing to do with non-passive events.
    if (!element) return

    const shouldDelegate = DELEGATE_EVENTS.includes(type)
    const defaultPrevented = mutLevel === MutLevel.Final

    if (shouldDelegate) {
      if (this._$delegatedEventListeners[type]) return
      this._$delegatedEventListeners[type] = true

      document.body.addEventListener(
        type,
        (ev) => {
          if (defaultPrevented) ev.preventDefault()
          this._$trigger(ev, type, this._$getEventDetail(ev), ev.bubbles, ev.composed)
        },
        { capture: true },
      )
      return
    }

    const elementEventListeners = capture
      ? this._$elementCaptureEventListeners
      : this._$elementEventListeners
    if (!elementEventListeners.has(element)) elementEventListeners.set(element, Object.create(null))
    const listeners = elementEventListeners.get(element)!
    if (listeners[type]) return
    listeners[type] = true

    element.addEventListener(
      type,
      (ev) => {
        if (this._$triggedEvents.has(ev)) return
        this._$triggedEvents.add(ev)
        if (defaultPrevented) ev.preventDefault()
        this._$trigger(ev, type, this._$getEventDetail(ev), ev.bubbles, ev.composed)
      },
      { capture },
    )
  }

  setModelBindingStat(
    element: Element,
    attributeName: string,
    listener: ((newValue: unknown) => void) | null,
  ): void {
    const updateEventListener = (evName: string, valueFn: () => void) => {
      if (!element._$wxArgs) {
        element._$wxArgs = {
          modelListeners: Object.create(null) as {
            [name: string]: ((newValue: unknown) => void) | null
          },
        }
      }
      if (element._$wxArgs.modelListeners[attributeName] === undefined) {
        if (!listener) return
        element._$wxArgs.modelListeners[attributeName] = listener
        element.addEventListener(evName, () => {
          const listener = element._$wxArgs?.modelListeners[attributeName]
          listener?.(valueFn())
        })
      }
      element._$wxArgs.modelListeners[attributeName] = listener
    }
    const tagName = element.tagName
    let valid = false
    if (tagName === 'INPUT') {
      const elem = element as unknown as HTMLInputElement
      const type = elem.type
      if (type === 'checkbox') {
        if (attributeName === 'checked') {
          valid = true
          updateEventListener('change', () => elem.checked)
        }
      } else if (type === 'radio') {
        if (attributeName === 'checked') {
          valid = true
          updateEventListener('change', () => elem.checked)
        }
      } else {
        if (attributeName === 'value') {
          valid = true
          updateEventListener('input', () => elem.value)
        }
      }
    } else if (tagName === 'TEXTAREA') {
      const elem = element as unknown as HTMLTextAreaElement
      if (attributeName === 'value') {
        valid = true
        updateEventListener('input', () => elem.value)
      }
    } else if (tagName === 'SELECT') {
      const elem = element as unknown as HTMLSelectElement
      if (attributeName === 'value') {
        valid = true
        updateEventListener('change', () => elem.value)
      }
    }
    if (!valid) {
      triggerWarning(
        `unsupported model binding on "${attributeName}" of "${tagName.toLowerCase()}" element.`,
      )
    }
  }

  createIntersectionObserver(
    targetElement: Element,
    relativeElement: Element | null,
    relativeElementMargin: string,
    thresholds: number[],
    listener: (res: IntersectionStatus) => void,
  ): Observer {
    const observer = new IntersectionObserver(
      (info) => {
        info.forEach((entry) => {
          listener({
            intersectionRatio: entry.intersectionRatio,
            boundingClientRect: entry.boundingClientRect,
            intersectionRect: entry.intersectionRect,
            rootBounds: entry.rootBounds,
            time: entry.time,
            isIntersecting: entry.isIntersecting,
          })
        })
      },
      {
        root: relativeElement as unknown as HTMLElement,
        rootMargin: relativeElementMargin,
        threshold: thresholds,
      },
    )
    observer.observe(targetElement as unknown as HTMLElement)
    return {
      disconnect() {
        observer.disconnect()
      },
    }
  }

  createResizeObserver(
    targetElement: Element,
    mode: shared.ResizeObserverMode,
    listener: (res: shared.ResizeStatus) => void,
  ): Observer {
    const observer = new ResizeObserver((entries) => {
      entries.forEach((entry) => {
        const elem = entry.target
        const isVertialWritingMode = window
          .getComputedStyle(elem)
          .writingMode.startsWith('vertical-')
        if (entry.contentBoxSize.length !== 1 || entry.borderBoxSize.length !== 1) {
          // eslint-disable-next-line no-console
          console.error('currently multiple boxes are not supported in resize observer')
          return
        }
        const contentBox = entry.contentBoxSize[0]!
        const borderBox = entry.borderBoxSize[0]!
        listener({
          boundingContentBoxWidth: isVertialWritingMode
            ? contentBox.blockSize
            : contentBox.inlineSize,
          boundingContentBoxHeight: isVertialWritingMode
            ? contentBox.inlineSize
            : contentBox.blockSize,
          boundingBorderBoxWidth: isVertialWritingMode ? borderBox.blockSize : borderBox.inlineSize,
          boundingBorderBoxHeight: isVertialWritingMode
            ? borderBox.inlineSize
            : borderBox.blockSize,
        })
      })
    })
    const box = mode === shared.ResizeObserverMode.BorderBox ? 'border-box' : 'content-box'
    observer.observe(targetElement as unknown as HTMLElement, { box })
    return {
      disconnect() {
        observer.disconnect()
      },
    }
  }

  createMediaQueryObserver(
    status: MediaQueryStatus,
    listener: (res: { matches: boolean }) => void,
  ): Observer {
    const calcMatches = () => {
      const width = document.documentElement.clientWidth
      const height = document.documentElement.clientHeight
      if (status.width !== undefined && width !== status.width) return false
      if (status.maxWidth !== undefined && width > status.maxWidth) return false
      if (status.minWidth !== undefined && width < status.minWidth) return false
      if (status.width !== undefined && height !== status.height) return false
      if (status.maxHeight !== undefined && height > status.maxHeight) return false
      if (status.minHeight !== undefined && height < status.minHeight) return false
      const orientation = width > height ? 'landscape' : 'portrait'
      if (orientation !== status.orientation) return false
      return true
    }
    let curMatches: boolean | null = null
    const listenerFunc = () => {
      const matches = calcMatches()
      if (curMatches === matches) return
      curMatches = matches
      listener({ matches })
    }
    setTimeout(listenerFunc, 0)
    window.addEventListener('resize', listenerFunc)
    return {
      disconnect() {
        window.removeEventListener('resize', listenerFunc)
      },
    }
  }

  getContext(element: Element, cb: (res: unknown) => void): void {
    cb(element)
  }

  setFocusedNode(target: Element): void {
    ;(target as unknown as HTMLElement).focus()
  }

  getFocusedNode(cb: (node: GlassEaselNode | null) => void): void {
    let node = document.activeElement as Element | null
    while (!node?.__wxElement) {
      node = node?.parentNode || null
    }
    cb(node?.__wxElement ?? null)
  }

  onWindowResize(
    cb: (res: { width: number; height: number; devicePixelRatio: number }) => void,
  ): void {
    window.addEventListener('resize', () => {
      cb({
        width: this.getWindowWidth(),
        height: this.getWindowHeight(),
        devicePixelRatio: this.getDevicePixelRatio(),
      })
    })
  }

  onThemeChange(cb: (res: { theme: string }) => void): void {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      cb({ theme: this.getTheme() })
    })
  }

  elementFromPoint(left: number, top: number, cb: (node: GlassEaselElement | null) => void): void {
    let node = document.elementFromPoint(left, top) as Element | null
    while (node !== null && !node.__wxElement) {
      node = node?.parentNode || null
    }
    cb(node?.__wxElement ?? null)
  }

  getAllComputedStyles(
    target: Element,
    cb: (res: shared.GetAllComputedStylesResponses) => void,
  ): void {
    const style = window.getComputedStyle(target as unknown as HTMLElement)
    const result = collectStyleSheetProperties(style)
    cb({ properties: result })
  }

  getPartialComputedStyles(
    target: Element,
    properties: string[],
    cb: (res: shared.GetAllComputedStylesResponses) => void,
  ): void {
    const style = window.getComputedStyle(target as unknown as HTMLElement)
    const result = collectStyleSheetProperties(style, properties)
    cb({ properties: result })
  }

  getPseudoComputedStyles(
    target: Element,
    pseudoType: string,
    cb: (res: shared.GetAllComputedStylesResponses) => void,
  ): void {
    const style = window.getComputedStyle(target as unknown as HTMLElement, `::${pseudoType}`)
    const result = collectStyleSheetProperties(style)
    cb({ properties: result })
  }

  getPartialPseudoComputedStyles(
    target: Element,
    pseudoType: string,
    properties: string[],
    cb: (res: shared.GetAllComputedStylesResponses) => void,
  ): void {
    const style = window.getComputedStyle(target as unknown as HTMLElement, `::${pseudoType}`)
    const result = collectStyleSheetProperties(style, properties)
    cb({ properties: result })
  }

  getBoxModel(
    target: Element,
    cb: (res: {
      margin: shared.BoundingClientRect
      border: shared.BoundingClientRect
      padding: shared.BoundingClientRect
      content: shared.BoundingClientRect
    }) => void,
  ): void {
    const rect = (target as unknown as HTMLElement).getBoundingClientRect()
    const computed = window.getComputedStyle(target as unknown as HTMLElement)

    const marginLeft = parseFloat(computed.marginLeft)
    const marginTop = parseFloat(computed.marginTop)
    const marginRight = parseFloat(computed.marginRight)
    const marginBottom = parseFloat(computed.marginBottom)

    const borderLeft = parseFloat(computed.borderLeftWidth)
    const borderTop = parseFloat(computed.borderTopWidth)
    const borderRight = parseFloat(computed.borderRightWidth)
    const borderBottom = parseFloat(computed.borderBottomWidth)

    const paddingLeft = parseFloat(computed.paddingLeft)
    const paddingTop = parseFloat(computed.paddingTop)
    const paddingRight = parseFloat(computed.paddingRight)
    const paddingBottom = parseFloat(computed.paddingBottom)

    const border = rect
    const margin = {
      left: border.left - marginLeft,
      top: border.top - marginTop,
      width: border.width + marginRight + marginLeft,
      height: border.height + marginTop + marginBottom,
    }
    const padding = {
      left: border.left + borderLeft,
      top: border.top + borderTop,
      width: border.width - borderRight - borderLeft,
      height: border.height - borderTop - borderBottom,
    }
    const content = {
      left: padding.left + paddingLeft,
      top: padding.top + paddingTop,
      width: padding.width - paddingRight - paddingLeft,
      height: padding.height - paddingTop - paddingBottom,
    }
    cb({ margin, border, padding, content })
  }

  getPseudoTypes(target: Element, cb: (res: string[]) => void): void {
    const ret: string[] = []
    const htmlElement = target as unknown as HTMLElement
    ALL_PSEUDO_TYPES.forEach((pseudoType) => {
      const pseudoClass = `::${pseudoType}`
      const pseudoStyle = window.getComputedStyle(htmlElement, pseudoClass)
      const pseudoExists =
        pseudoStyle.getPropertyValue('content') !== 'none' &&
        pseudoStyle.getPropertyValue('display') !== 'none' &&
        pseudoStyle.getPropertyValue('visibility') !== 'hidden'
      if (!pseudoExists) return
      ret.push(pseudoType)
    })
    cb(ret)
  }

  setScrollPosition(
    target: Element,
    scrollLeft: number,
    scrollTop: number,
    duration: number,
  ): void {
    if (scrollLeft <= 0 && scrollTop <= 0) {
      ;(target as unknown as HTMLElement).scrollIntoView({
        behavior: duration !== 0 ? 'smooth' : 'auto',
      })
    } else {
      const { left, top } = (target as unknown as HTMLElement).getBoundingClientRect()
      window.scrollTo({
        left: left + scrollLeft,
        top: top + scrollTop,
        behavior: duration !== 0 ? 'smooth' : 'auto',
      })
    }
  }

  private queryMatchedRules(
    sheetIndex: number,
    sheet: CSSStyleSheet,
    elem: HTMLElement,
    pseudoType?: string,
  ): shared.CSSRule[] {
    const rules: shared.CSSRule[] = []
    const pseudoRegexp = pseudoType ? new RegExp(`:{1,2}${pseudoType}$`) : null
    forEachStyleSheetRule(sheet, (ruleIndex, cssRule, ancestors) => {
      if (cssRule instanceof CSSStyleRule) {
        const mediaQueries: string[] = []
        for (let i = 0; i < ancestors.length; i += 1) {
          const cssRule = ancestors[i]!
          if (cssRule instanceof CSSMediaRule) {
            if (!matchMedia(cssRule.conditionText).matches) {
              return
            }
            mediaQueries.push(`@media ${cssRule.conditionText}`)
          } else if (
            typeof CSSLayerBlockRule !== 'undefined' &&
            cssRule instanceof CSSLayerBlockRule
          ) {
            mediaQueries.push(`@layer ${cssRule.name}`)
          }
        }
        const selector = cssRule.selectorText
        let selectorMatches = false
        const selectors = splitCSSSelectors(selector).map((selector) => {
          const matches = pseudoRegexp
            ? pseudoRegexp.test(selector) && elem.matches(selector.replace(pseudoRegexp, ''))
            : elem.matches(selector)
          selectorMatches ||= matches
          return {
            text: selector,
            matches,
          }
        })
        if (!selectorMatches) return
        const propertyText = cssRule.style.cssText
        const properties = collectStyleSheetProperties(cssRule.style)
        rules.push({
          sheetIndex,
          ruleIndex,
          inlineText: cssRule.cssText,
          mediaQueries,
          selector,
          selectors,
          properties,
          propertyText,
          weightHighBits: 0, // FIXME infer priority values
        })
      }
    })
    return rules
  }

  getMatchedRules(target: Element, cb: (res: shared.GetMatchedRulesResponses) => void): void {
    const elem = target as unknown as HTMLElement
    const sheets = document.styleSheets
    const rules: shared.CSSRule[] = []
    for (let i = 0; i < sheets.length; i += 1) {
      const sheet = sheets[i]!
      rules.push(...this.queryMatchedRules(i, sheet, elem))
    }
    const inlineText = elem.style.cssText
    const inline = collectStyleSheetProperties(elem.style)
    cb({ inline, inlineText, rules })
  }

  getPseudoMatchedRules(
    target: Element,
    pseudoType: string,
    cb: (res: shared.GetMatchedRulesResponses) => void,
  ): void {
    const elem = target as unknown as HTMLElement
    const sheets = document.styleSheets
    const rules: shared.CSSRule[] = []
    for (let i = 0; i < sheets.length; i += 1) {
      const sheet = sheets[i]!
      rules.push(...this.queryMatchedRules(i, sheet, elem, pseudoType))
    }
    cb({ inline: [], rules })
  }

  private iframe: HTMLIFrameElement | null = null

  private getIframe(): HTMLIFrameElement {
    if (!this.iframe) {
      this.iframe = document.createElement('iframe')
      this.iframe.style.display = 'none'
      document.body.appendChild(this.iframe)
    }
    return this.iframe
  }

  private getDefaultComputedStyles(target: Element): Record<string, string> {
    const iframeWindow = this.getIframe().contentWindow!
    const iframeDocument = iframeWindow.document
    const ele = iframeDocument.createElement(target.tagName)
    iframeDocument.body.appendChild(ele)
    const computed = iframeWindow.getComputedStyle(ele)
    const styles: Record<string, string> = {}
    for (let i = 0; i < computed.length; i += 1) {
      const name = computed[i]!
      styles[name] = computed.getPropertyValue(name)
    }
    ele.remove()
    return styles
  }

  private getModifiedComputedStyles(target: Element): Record<string, string> {
    const defaultStyles = this.getDefaultComputedStyles(target)
    const computedStyles = window.getComputedStyle(target as unknown as HTMLElement)
    const styles: Record<string, string> = {}
    for (let i = 0; i < computedStyles.length; i += 1) {
      const prop = computedStyles[i]!
      if (['blockSize'].includes(prop)) continue
      if (computedStyles.getPropertyValue(prop) !== defaultStyles[prop]) {
        styles[prop] = computedStyles.getPropertyValue(prop)
      }
    }
    return styles
  }

  getInheritedRules(target: Element, cb: (res: shared.GetInheritedRulesResponses) => void): void {
    const computed = this.getModifiedComputedStyles(target)
    const documentElement = window.document.documentElement
    const ret: shared.CSSRule[][] = []
    for (
      let currEle = target.parentNode;
      currEle && (currEle as any) !== documentElement;
      currEle = currEle.parentNode
    ) {
      const matchedRules: shared.CSSRule[] = []
      let matched!: shared.CSSRule[]
      this.getMatchedRules(currEle, ({ rules }) => {
        matched = rules
      })
      for (let i = 0; i < matched.length; i += 1) {
        const rule = matched[i]!
        const containsComputedName = rule.properties.some((property) => {
          const computedName = property.name.replace(/-(.|$)/g, (s) =>
            s[1] ? s[1].toUpperCase() : '',
          )
          return computedName in computed
        })
        if (containsComputedName) {
          matchedRules.push(rule)
        }
      }
      if (matchedRules.length) ret.push(matchedRules)
    }
    cb({ rules: ret })
  }

  private findStyleRule(sheetIndex: number, ruleIndex: number): CSSStyleRule | null {
    const sheets = document.styleSheets
    const sheet = sheets[sheetIndex]
    const rule = sheet?.cssRules[ruleIndex]
    if (rule?.constructor.name === 'CSSStyleRule') {
      return rule as CSSStyleRule
    }
    return null
  }

  replaceStyleSheetAllProperties(
    sheetIndex: number,
    ruleIndex: number,
    inlineStyle: string,
    cb: (propertyIndex: number | null) => void,
  ) {
    const rule = this.findStyleRule(sheetIndex, ruleIndex)
    if (!rule) {
      cb(null)
      return
    }
    rule.style.cssText = inlineStyle
    cb(0)
  }

  private _stopOverlayInspectHandler: (() => void) | null = null

  startOverlayInspect(cb: (event: string, node: GlassEaselElement | null) => void): void {
    if (this._stopOverlayInspectHandler) return
    const originalPointerEvents = window.document.body.style.pointerEvents
    window.document.body.style.pointerEvents = 'none'

    const handleClick = (e: MouseEvent) => {
      e.preventDefault()
      const { x, y } = e
      window.document.body.style.pointerEvents = originalPointerEvents
      this.elementFromPoint(x, y, (node) => {
        if (!this._stopOverlayInspectHandler) return
        window.document.body.style.pointerEvents = 'none'
        cb('tap', node)
      })
    }

    const handleMouseMove = debounce((e: MouseEvent) => {
      if (e.type === 'mouseout') {
        cb('mouseout', null)
      } else if (e.type === 'mousemove') {
        const { x, y } = e
        window.document.body.style.pointerEvents = originalPointerEvents
        this.elementFromPoint(x, y, (node) => {
          if (!this._stopOverlayInspectHandler) return
          window.document.body.style.pointerEvents = 'none'
          cb('mouseover', node)
        })
      }
    }, 100)

    window.addEventListener('click', handleClick)
    window.addEventListener('mousemove', handleMouseMove, {
      passive: true,
      capture: true,
    })
    window.addEventListener('mouseout', handleMouseMove, {
      passive: true,
      capture: true,
    })

    this._stopOverlayInspectHandler = () => {
      window.document.body.style.pointerEvents = originalPointerEvents
      window.removeEventListener('click', handleClick)
      window.removeEventListener('mousemove', handleMouseMove, { capture: true })
      window.removeEventListener('mouseout', handleMouseMove, { capture: true })
    }
  }

  stopOverlayInspect(): void {
    if (!this._stopOverlayInspectHandler) return
    this._stopOverlayInspectHandler()
    this._stopOverlayInspectHandler = null
  }

  getActiveElement(cb: (node: GlassEaselElement | null) => void): void {
    let node = document.activeElement as Element | null
    while (node !== null && !node.__wxElement) {
      node = node?.parentNode || null
    }
    cb(node?.__wxElement ?? null)
  }
}

const debounce = <Func extends (...args: any[]) => void>(func: Func, wait: number): Func => {
  let timeout: ReturnType<typeof setTimeout> | null = null
  return ((...args: Parameters<Func>) => {
    if (timeout !== null) {
      clearTimeout(timeout)
    }
    timeout = setTimeout(() => {
      timeout = null
      func(...args)
    }, wait)
  }) as Func
}

const collectStyleSheetProperties = (style: CSSStyleDeclaration, properties?: string[]) => {
  const result: shared.CSSProperty[] = []
  const propertiesNames = properties || style
  for (let i = 0; i < propertiesNames.length; i += 1) {
    const name = propertiesNames[i]!
    const important = style.getPropertyPriority(name) === 'important'
    const value = style.getPropertyValue(name)
    result.push({ name, value, important })
  }
  return result
}

const forEachStyleSheetRule = (
  sheet: CSSStyleSheet,
  f: (ruleIndex: number, cssRule: CSSRule, ancestors: CSSGroupingRule[]) => void,
) => {
  let ruleIndex = 0
  const ancestors: CSSGroupingRule[] = []
  const rec = (rules: CSSRuleList) => {
    for (let i = 0; i < rules.length; i += 1) {
      const cssRule = rules[i]!
      if (
        cssRule instanceof CSSConditionRule ||
        (typeof CSSLayerBlockRule !== 'undefined' && cssRule instanceof CSSLayerBlockRule)
      ) {
        ancestors.push(cssRule)
        rec(cssRule.cssRules)
        ancestors.pop()
      } else {
        f(ruleIndex, cssRule, ancestors)
        ruleIndex += 1
      }
    }
  }
  rec(sheet.cssRules)
}

function splitCSSSelectors(selectorText: string) {
  let currentSelector = ''
  const selectors = []
  let depth = 0
  let inString: false | string = false
  let escapeNext = false
  let inComment = false

  for (let i = 0; i < selectorText.length; i += 1) {
    const char = selectorText[i]!

    if (escapeNext) {
      currentSelector += char
      escapeNext = false
      continue
    }

    if (inComment) {
      if (char === '*' && i < selectorText.length - 1 && selectorText[i + 1] === '/') {
        inComment = false
        i += 1
      }
      continue
    }

    if (inString) {
      if (char === '\\') {
        escapeNext = true
      } else if (char === inString) {
        inString = false
      }
      currentSelector += char
      continue
    }

    switch (char) {
      case '/':
        if (selectorText[i + 1] === '*') {
          inComment = true
          i += 1
          break
        }
        currentSelector += char
        break
      case '\\':
        escapeNext = true
        currentSelector += char
        break
      case '"':
      case "'":
        inString = char
        currentSelector += char
        break
      case '(':
      case '[':
      case '{':
        depth += 1
        currentSelector += char
        break
      case ')':
      case ']':
      case '}':
        if (depth > 0) depth -= 1
        currentSelector += char
        break
      case ',':
        if (depth === 0) {
          selectors.push(currentSelector.trim())
          currentSelector = ''
        } else {
          currentSelector += char
        }
        break
      default:
        currentSelector += char
    }
  }

  if (currentSelector.trim()) selectors.push(currentSelector.trim())
  return selectors
}
