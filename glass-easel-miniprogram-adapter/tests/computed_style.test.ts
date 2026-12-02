import * as glassEasel from 'glass-easel'
import { MiniProgramEnv } from '../src'
import { tmpl } from './base/env'

describe('computed style', () => {
  test('query computed style of one node', () =>
    new Promise<undefined>((resolve) => {
      const env = new MiniProgramEnv()
      const codeSpace = env.createCodeSpace('', true)
      codeSpace.addComponentStaticConfig('page/comp', {})
      codeSpace.addCompiledTemplate(
        'page/comp',
        tmpl('<div id="a" style="color: red; width: 100px; background-color: blue">x</div>'),
      )
      codeSpace.componentEnv('page/comp', ({ Component }) =>
        Component()
          .lifetime('attached', function () {
            this.createSelectorQuery()
              .select('#a')
              .fields({ computedStyle: ['color', 'width', 'backgroundColor'] }, (res) => {
                expect(res).toStrictEqual({ color: 'red', width: '100px', backgroundColor: 'blue' })
                resolve(undefined)
              })
              .exec()
          })
          .register(),
      )
      const ab = env.associateBackend()
      const root = ab.createRoot('body', codeSpace, 'page/comp')
      glassEasel.Element.pretendAttached(root.getComponent())
    }))

  test('computed style takes the entries it was asked for', () =>
    new Promise<undefined>((resolve) => {
      const env = new MiniProgramEnv()
      const codeSpace = env.createCodeSpace('', true)
      codeSpace.addComponentStaticConfig('page/comp', {})
      codeSpace.addCompiledTemplate('page/comp', tmpl('<div id="a" style="width: 100px">x</div>'))
      codeSpace.componentEnv('page/comp', ({ Component }) =>
        Component()
          .lifetime('attached', function () {
            this.createSelectorQuery()
              .select('#a')
              .fields({ rect: true, size: true, computedStyle: ['width', 'left'] }, (res) => {
                // these two are written by the computed style, so they stay strings
                expect(res.width).toBe('100px')
                expect(typeof res.left).toBe('string')
                // the other layout entries are untouched
                expect(typeof res.top).toBe('number')
                expect(typeof res.height).toBe('number')
                resolve(undefined)
              })
              .exec()
          })
          .register(),
      )
      const ab = env.associateBackend()
      const root = ab.createRoot('body', codeSpace, 'page/comp')
      glassEasel.Element.pretendAttached(root.getComponent())
    }))
})
