/* globals document */

import { tmpl, domBackend } from '../base/env'
import * as glassEasel from '../../src'

const componentSpace = new glassEasel.ComponentSpace()
componentSpace.updateComponentOptions({
  writeFieldsToNode: true,
  writeIdToDOM: true,
})
componentSpace.defineComponent({
  is: '',
})

describe('domlike backend', () => {
  beforeAll(() => {
    domBackend.onEvent(glassEasel.Event.triggerBackendEvent)
  })

  describe('events', () => {
    it('tap event', () => {
      const ops: number[] = []
      let touch: Touch

      const Comp = componentSpace
        .define()
        .template(
          tmpl(`
          <div
            bind:tap="onTapWrapper"
            bind:touchstart="onTouchStartWrapper"
          >
            <span
              id="button"
              bind:tap="onTapButton"
              bind:touchstart="onTouchStartButton"
            ></span>
          </div>
        `),
        )
        .init(({ listener }) => {
          const onTapWrapper = listener<{ x: number; y: number }>((e) => {
            ops.push(1)
            expect(e.bubbles).toBe(true)
            expect(e.detail).toEqual({ x: -1, y: -1 })
          })

          const onTapButton = listener<{ x: number; y: number }>((e) => {
            ops.push(2)
            expect(e.bubbles).toBe(true)
            expect(e.detail).toEqual({ x: -1, y: -1 })
          })

          const onTouchStartWrapper = listener((e) => {
            ops.push(3)
            expect(e.bubbles).toBe(true)
            expect(e.detail).toEqual({
              altKey: false,
              changedTouches: [touch],
              ctrlKey: false,
              isTrusted: false,
              metaKey: false,
              shiftKey: false,
              targetTouches: [],
              touches: [touch],
            })
          })

          const onTouchStartButton = listener((e) => {
            ops.push(4)
            expect(e.bubbles).toBe(true)
            expect(e.detail).toEqual({
              altKey: false,
              changedTouches: [touch],
              ctrlKey: false,
              isTrusted: false,
              metaKey: false,
              shiftKey: false,
              targetTouches: [],
              touches: [touch],
            })
          })

          return {
            onTapWrapper,
            onTapButton,
            onTouchStartWrapper,
            onTouchStartButton,
          }
        })
        .registerComponent()

      const comp = glassEasel.Component.createWithContext('root', Comp, domBackend)
      const placeholder = document.createElement('span')
      document.body.appendChild(placeholder)
      glassEasel.Element.replaceDocumentElement(
        comp,
        document.body as any as glassEasel.GeneralBackendElement,
        placeholder as any as glassEasel.GeneralBackendElement,
      )

      const button = (comp.$.button as glassEasel.Element).$$ as any as HTMLSpanElement

      touch = {
        identifier: 0,
        clientX: -1,
        clientY: -1,
        pageX: -1,
        pageY: -1,
        screenX: -1,
        screenY: -1,
        force: 1,
        radiusX: 1,
        radiusY: 1,
        rotationAngle: 0,
        target: button,
      }

      const touchstart = new TouchEvent('touchstart', {
        touches: [touch],
        changedTouches: [touch],
        bubbles: true,
        composed: true,
      })
      button.dispatchEvent(touchstart)
      const touchend = new TouchEvent('touchend', {
        touches: [],
        changedTouches: [touch],
        bubbles: true,
        composed: true,
      })
      button.dispatchEvent(touchend)
      expect(ops).toEqual([4, 3, 2, 1])
    })
    it('non-delegate event', () => {
      const ops: number[] = []

      const Comp = componentSpace
        .define()
        .template(
          tmpl(`
          <div
            bind:keydown="onKeydownWrapper"
          >
            <span
              id="button"
              bind:keydown="onKeydownButton"
            ></span>
          </div>
        `),
        )
        .init(({ listener }) => {
          const onKeydownWrapper = listener((e) => {
            ops.push(5)
            expect(e.bubbles).toBe(true)
          })

          const onKeydownButton = listener((e) => {
            ops.push(6)
            expect(e.bubbles).toBe(true)
          })

          return {
            onKeydownWrapper,
            onKeydownButton,
          }
        })
        .registerComponent()

      const comp = glassEasel.Component.createWithContext('root', Comp, domBackend)
      const placeholder = document.createElement('span')
      document.body.appendChild(placeholder)
      glassEasel.Element.replaceDocumentElement(
        comp,
        document.body as any as glassEasel.GeneralBackendElement,
        placeholder as any as glassEasel.GeneralBackendElement,
      )

      const button = (comp.$.button as glassEasel.Element).$$ as any as HTMLSpanElement

      const keydown = new Event('keydown', {
        bubbles: true,
        composed: true,
      })
      button.dispatchEvent(keydown)
      expect(ops).toEqual([6, 5])
    })
    it('non-bubble event', () => {
      const ops: number[] = []

      const Comp = componentSpace
        .define()
        .template(
          tmpl(`
          <div
            bind:focus="onFocusWrapper"
          >
            <span
              id="button"
              bind:focus="onFocusButton"
            ></span>
          </div>
        `),
        )
        .init(({ listener }) => {
          const onFocusWrapper = listener((e) => {
            ops.push(5)
            expect(e.bubbles).toBe(false)
          })

          const onFocusButton = listener((e) => {
            ops.push(6)
            expect(e.bubbles).toBe(false)
          })

          return {
            onFocusWrapper,
            onFocusButton,
          }
        })
        .registerComponent()

      const comp = glassEasel.Component.createWithContext('root', Comp, domBackend)
      const placeholder = document.createElement('span')
      document.body.appendChild(placeholder)
      glassEasel.Element.replaceDocumentElement(
        comp,
        document.body as any as glassEasel.GeneralBackendElement,
        placeholder as any as glassEasel.GeneralBackendElement,
      )

      const button = (comp.$.button as glassEasel.Element).$$ as any as HTMLSpanElement

      const focus = new Event('focus', {
        bubbles: false,
        composed: false,
      })
      button.dispatchEvent(focus)
      expect(ops).toEqual([6])
    })
    it('native-rendering event', () => {
      let ops: number[] = []

      const Native = componentSpace
        .define()
        .options({
          externalComponent: true,
        })
        .template(
          tmpl(`
          <div id="div" bind:click="onClick"><slot /></div>
        `),
        )
        .init(({ listener }) => {
          const onClick = listener(() => {
            ops.push(1)
          })

          return {
            onClick,
          }
        })
        .registerComponent()

      const Comp = componentSpace
        .define()
        .template(
          tmpl(`
          <div bind:click="onClick"><slot /></div>
        `),
        )
        .init(({ listener }) => {
          const onClick = listener(() => {
            ops.push(2)
          })

          return {
            onClick,
          }
        })
        .registerComponent()

      const Root = componentSpace
        .define()
        .usingComponents({
          native: Native,
          comp: Comp,
        })
        .template(
          tmpl(`
          <comp bind:click="onClick">
            <native id="native">
              <button id="button">Click</button>
            </native>
          </comp>
        `),
        )
        .init(({ listener }) => {
          const onClick = listener(() => {
            ops.push(3)
          })

          return {
            onClick,
          }
        })
        .registerComponent()

      const comp = glassEasel.Component.createWithContext('root', Root, domBackend)
      const placeholder = document.createElement('span')
      document.body.appendChild(placeholder)
      glassEasel.Element.replaceDocumentElement(
        comp,
        document.body as any as glassEasel.GeneralBackendElement,
        placeholder as any as glassEasel.GeneralBackendElement,
      )

      const button = (comp.$.button as glassEasel.Element).$$ as any as HTMLButtonElement
      const native = (comp.$.native as glassEasel.GeneralComponent).$$ as any as HTMLElement
      const nativeDiv = (comp.$.native as glassEasel.GeneralComponent).$.div as any as HTMLElement

      const click = new MouseEvent('click', {
        bubbles: true,
        composed: true,
      })
      button.dispatchEvent(click)
      expect(ops).toEqual([1, 2, 3])

      ops = []
      nativeDiv.dispatchEvent(click)
      expect(ops).toEqual([1, 2, 3])

      ops = []
      native.dispatchEvent(click)
      expect(ops).toEqual([2, 3])
    })
    it('longpress suppresses tap when listener exists, and preserves tap otherwise', () => {
      jest.useFakeTimers()
      try {
        const log: string[] = []
        const Comp = componentSpace
          .define()
          .template(
            tmpl(`
              <div
                id="card"
                bind:tap="onCardTap"
                bind:longpress="onCardLongPress"
                bind:touchend="onCardTouchEnd"
                bind:canceltap="onCardCancelTap"
              >
                <span id="card-inner">Card</span>
              </div>
              <div id="plain" bind:tap="onPlainTap">Plain</div>
            `),
          )
          .init(({ listener }) => ({
            onCardTap: listener(() => {
              log.push('card:tap')
            }),
            onCardLongPress: listener<{ x: number; y: number }>((e) => {
              log.push(`card:longpress:${e.detail.x},${e.detail.y}`)
            }),
            onCardTouchEnd: listener(() => {
              log.push('card:touchend')
            }),
            onCardCancelTap: listener(() => {
              log.push('card:canceltap')
            }),
            onPlainTap: listener(() => {
              log.push('plain:tap')
            }),
          }))
          .registerComponent()

        const comp = glassEasel.Component.createWithContext('root', Comp, domBackend)
        const placeholder = document.createElement('span')
        document.body.appendChild(placeholder)
        glassEasel.Element.replaceDocumentElement(
          comp,
          document.body as any as glassEasel.GeneralBackendElement,
          placeholder as any as glassEasel.GeneralBackendElement,
        )

        const makeTouch = (target: EventTarget, id: number, x: number, y: number) =>
          ({
            identifier: id,
            clientX: x,
            clientY: y,
            pageX: x,
            pageY: y,
            screenX: x,
            screenY: y,
            force: 1,
            radiusX: 1,
            radiusY: 1,
            rotationAngle: 0,
            target,
          } as Touch)

        const cardInner = (comp.$['card-inner'] as glassEasel.Element).$$ as any as HTMLElement
        const plain = (comp.$.plain as glassEasel.Element).$$ as any as HTMLElement

        // 1. Long press on node with bind:longpress + bind:tap -> fires longpress, suppresses tap
        const t1 = makeTouch(cardInner, 1, 20, 30)
        cardInner.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [t1],
            changedTouches: [t1],
            bubbles: true,
            composed: true,
          }),
        )
        jest.advanceTimersByTime(360)
        cardInner.dispatchEvent(
          new TouchEvent('touchend', {
            touches: [],
            changedTouches: [t1],
            bubbles: true,
            composed: true,
          }),
        )
        expect(log).toEqual(['card:longpress:20,30', 'card:touchend', 'card:canceltap'])

        // 2. Short tap on the same node still fires tap normally
        log.length = 0
        const t2 = makeTouch(cardInner, 2, 20, 30)
        cardInner.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [t2],
            changedTouches: [t2],
            bubbles: true,
            composed: true,
          }),
        )
        jest.advanceTimersByTime(50)
        cardInner.dispatchEvent(
          new TouchEvent('touchend', {
            touches: [],
            changedTouches: [t2],
            bubbles: true,
            composed: true,
          }),
        )
        expect(log).toEqual(['card:touchend', 'card:tap'])

        // 3. Slow press on plain button without longpress/longtap listener still fires tap
        log.length = 0
        const t3 = makeTouch(plain, 3, 10, 10)
        plain.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [t3],
            changedTouches: [t3],
            bubbles: true,
            composed: true,
          }),
        )
        jest.advanceTimersByTime(400)
        plain.dispatchEvent(
          new TouchEvent('touchend', {
            touches: [],
            changedTouches: [t3],
            bubbles: true,
            composed: true,
          }),
        )
        expect(log).toEqual(['plain:tap'])

        // 4. Moving beyond threshold cancels pending longpress and fires canceltap only
        log.length = 0
        const t4Start = makeTouch(cardInner, 4, 20, 30)
        const t4Moved = makeTouch(cardInner, 4, 40, 30)
        cardInner.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [t4Start],
            changedTouches: [t4Start],
            bubbles: true,
            composed: true,
          }),
        )
        cardInner.dispatchEvent(
          new TouchEvent('touchmove', {
            touches: [t4Moved],
            changedTouches: [t4Moved],
            bubbles: true,
            composed: true,
          }),
        )
        jest.advanceTimersByTime(400)
        cardInner.dispatchEvent(
          new TouchEvent('touchend', {
            touches: [],
            changedTouches: [t4Moved],
            bubbles: true,
            composed: true,
          }),
        )
        expect(log).toEqual(['card:canceltap', 'card:touchend'])

        // 5. Multi-touch cancels pending single-finger longpress timer
        log.length = 0
        const f1 = makeTouch(cardInner, 5, 20, 30)
        const f2 = makeTouch(cardInner, 6, 80, 90)
        cardInner.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [f1],
            changedTouches: [f1],
            bubbles: true,
            composed: true,
          }),
        )
        cardInner.dispatchEvent(
          new TouchEvent('touchstart', {
            touches: [f1, f2],
            changedTouches: [f2],
            bubbles: true,
            composed: true,
          }),
        )
        jest.advanceTimersByTime(400)
        cardInner.dispatchEvent(
          new TouchEvent('touchcancel', {
            touches: [],
            changedTouches: [f1, f2],
            bubbles: true,
            composed: true,
          }),
        )
        expect(log.some((entry) => entry.startsWith('card:longpress'))).toBe(false)
      } finally {
        jest.useRealTimers()
      }
    })
  })

  describe('render', () => {
    it('render should work', async () => {
      let renderCallback = false
      await new Promise<void>((resolve) => {
        domBackend.render(() => {
          renderCallback = true
          resolve()
        })
      })
      expect(renderCallback).toBe(true)
    })
  })
})
