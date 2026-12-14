// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { App } from '../viewer/src/App'
import { graphPath } from './graph'

const graphJson = readFileSync(graphPath, 'utf8')

let viewportWidth = 1400

beforeAll(() => {
  globalThis.matchMedia = ((query: string) => ({
    media: query,
    matches: viewportWidth <= Number(/max-width:\s*(\d+)px/.exec(query)?.[1] ?? 0),
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof globalThis.matchMedia
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.DOMMatrixReadOnly = class {
    m22 = 1
  } as unknown as typeof globalThis.DOMMatrixReadOnly
  globalThis.fetch = (async (url: string) => ({
    ok: String(url).endsWith('graph.json'),
    status: 200,
    statusText: 'OK',
    json: async () => JSON.parse(graphJson),
  })) as unknown as typeof globalThis.fetch
})

async function render() {
  const container = document.createElement('div')
  document.body.append(container)
  await act(async () => {
    createRoot(container).render(<App />)
  })
  return container
}

function drawn(container: HTMLElement): ReadonlyArray<string> {
  return [...container.querySelectorAll('.react-flow__node-declaration')].map(
    (node) => node.getAttribute('data-id') as string,
  )
}

/** React listens to its own value setter, so assigning `value` is not typing. */
function type(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
    ?.set as (this: HTMLInputElement, text: string) => void
  setter.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

function declaration(container: HTMLElement, id: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)
  if (found === null) throw new Error(`${id} is not drawn`)
  return found
}

describe('viewer', () => {
  beforeEach(() => {
    viewportWidth = 1400
    history.replaceState(null, '', '/')
    document.body.replaceChildren()
  })

  it('lays out three panes over the generated graph', async () => {
    const container = await render()
    expect(container.querySelector('.explorer')).not.toBeNull()
    expect(container.querySelector('.graph')).not.toBeNull()
    expect(container.querySelector('.detail')).not.toBeNull()
    expect(container.textContent).toContain('Lean 4.35.0')
    expect(container.textContent).toContain('Fixture.Stock.reserve')
  })

  it('shows the Lean source of the declaration that was clicked', async () => {
    const container = await render()
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.declarations button')]
    const target = buttons.find((button) => button.textContent?.endsWith('Fixture.Stock.reserve'))
    expect(target).toBeDefined()
    await act(async () => {
      target!.click()
    })
    const detail = container.querySelector('.detail')
    expect(detail?.textContent).toContain('Fixture/Inventory.lean:26')
    expect(detail?.querySelector('pre.source')?.textContent).toContain(
      'def Stock.reserve (s : Stock) (q : Quantity) : Option Stock :=',
    )
    expect(detail?.textContent).toContain('Depends on')
  })

  it('keeps the whole graph when a drawn declaration is clicked', async () => {
    const container = await render()
    const before = drawn(container)
    expect(before.length).toBeGreaterThan(20)
    await act(async () => {
      declaration(container, 'Fixture.Stock').click()
    })
    expect(drawn(container)).toEqual(before)
    expect(location.search).toBe('?sel=Fixture.Stock')
    expect(container.querySelector('.detail')?.textContent).toContain('Fixture.Stock')
    expect(container.querySelector('.react-flow__node.is-selected')).not.toBeNull()
  })

  it('explores from a declaration, and comes back to where it was', async () => {
    const container = await render()
    const whole = drawn(container)
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-id="Fixture.Stock"] .declaration-node-focus')!.click()
    })
    expect(location.search).toBe('?focus=Fixture.Stock&sel=Fixture.Stock')
    expect(drawn(container)).toEqual(['Fixture.Quantity', 'Fixture.SkuId', 'Fixture.Stock'])
    expect([...container.querySelectorAll('.breadcrumbs .crumb')].map((c) => c.textContent)).toEqual(
      ['whole project', 'Stock'],
    )

    await act(async () => {
      container.querySelector<HTMLButtonElement>('.breadcrumbs .crumb')!.click()
    })
    expect(drawn(container)).toEqual(whole)
    expect(location.search).toBe('?sel=Fixture.Stock')
  })

  it('opens on the view a link describes', async () => {
    history.replaceState(null, '', '/?focus=Fixture.Stock&depth=1&dir=upstream')
    const container = await render()
    expect(drawn(container)).toEqual([
      'Fixture.Stock',
      'Fixture.Stock.available',
      'Fixture.Stock.release',
      'Fixture.Stock.reserve',
      'Fixture.Stock.totalUnits',
      'Fixture.available_le_total',
      'Fixture.release_preserves_on_hand',
      'Fixture.reserve_preserves_on_hand',
      'Fixture.stockLedgerIsConsistent',
    ])
  })

  it('jumps to a declaration from the command palette', async () => {
    const container = await render()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }))
    })
    const input = document.querySelector<HTMLInputElement>('.palette input')
    expect(input).not.toBeNull()
    await act(async () => {
      type(input as HTMLInputElement, 'stock.res')
    })
    const results = [...document.querySelectorAll('.palette-results button')]
    expect(results.map((button) => button.textContent)).toEqual([
      'definitionFixture.Stock.reserveFixture.Inventory',
    ])
    await act(async () => {
      ;(results[0] as HTMLButtonElement).click()
    })
    expect(document.querySelector('.palette')).toBeNull()
    expect(location.search).toBe('?focus=Fixture.Stock.reserve&sel=Fixture.Stock.reserve')
    expect(drawn(container)).toContain('Fixture.Stock.reserve')
  })

  it('groups the drawing by module until the reader turns it off', async () => {
    const container = await render()
    const modules = () =>
      [...container.querySelectorAll('.module-node-label')].map((node) => node.textContent)
    expect(modules()).toEqual([
      'Fixture.Core',
      'Fixture.Invariant',
      'Fixture.Inventory',
      'Fixture.Order',
      'Fixture.Payment',
    ])
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.graph-toolbar .toggle')!.click()
    })
    expect(modules()).toEqual([])
    expect(location.search).toBe('?group=off')
  })

  it('draws what the chosen lens answers, and says which question that is', async () => {
    const container = await render()
    const tab = (label: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('.explorer .modes button')].find(
        (button) => button.textContent === label,
      )!

    await act(async () => {
      tab('Structure').click()
    })
    expect(location.search).toBe('?lens=structure')
    expect(container.querySelector('.lens-question')?.textContent).toBe(
      'How the entities relate: which type is built out of which.',
    )
    expect(drawn(container)).toEqual([
      'Fixture.Order',
      'Fixture.OrderId',
      'Fixture.OrderLine',
      'Fixture.OrderStatus',
      'Fixture.Payment',
      'Fixture.Quantity',
      'Fixture.Reservation',
      'Fixture.SkuId',
      'Fixture.Stock',
    ])

    await act(async () => {
      tab('Behaviour').click()
    })
    expect(location.search).toBe('?lens=behaviour')
    expect(drawn(container)).not.toContain('Fixture.Stock')
    expect(drawn(container)).toContain('Fixture.Stock.reserve')

    await act(async () => {
      tab('Domain').click()
    })
    expect(location.search).toBe('')
    expect(drawn(container)).toContain('Fixture.Stock')
  })

  it('shows what the project is made of before anything is picked', async () => {
    const container = await render()
    const detail = () => container.querySelector('.detail') as HTMLElement
    expect(detail().textContent).toContain('Most depended on')
    const first = detail().querySelector('.edges button') as HTMLButtonElement
    expect(first.textContent).toContain('Fixture.Quantity')
    await act(async () => {
      first.click()
    })
    expect(detail().textContent).toContain('Fields')
  })

  it('draws the focused declaration and its dependencies', async () => {
    const container = await render()
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('.declarations button')]
    await act(async () => {
      buttons.find((button) => button.textContent?.endsWith('Fixture.Stock'))!.click()
    })
    const drawn = [...container.querySelectorAll('.react-flow__node')].map(
      (node) => node.textContent,
    )
    expect(drawn.join(' ')).toContain('Stock')
    expect(drawn.join(' ')).toContain('Quantity')
  })
})

describe('viewer on a phone', () => {
  beforeEach(() => {
    viewportWidth = 390
    document.body.replaceChildren()
  })

  it('shows one pane at a time, with the graph first', async () => {
    const container = await render()
    expect(container.querySelector('.layout.narrow')).not.toBeNull()
    expect([...container.querySelectorAll<HTMLButtonElement>('.tabs button')].map((tab) =>
      tab.textContent,
    )).toEqual(['Declarations', 'Graph', 'Source'])
    expect(container.querySelector('.graph')).not.toBeNull()
    expect(container.querySelector('.explorer')).toBeNull()
    expect(container.querySelector('.detail')).toBeNull()
    expect(container.querySelectorAll('.react-flow__node').length).toBeGreaterThan(0)
  })

  it('switches to the pane its tab names', async () => {
    const container = await render()
    const tab = (label: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('.tabs button')].find(
        (candidate) => candidate.textContent === label,
      )!
    await act(async () => {
      tab('Declarations').click()
    })
    expect(container.querySelector('.explorer')).not.toBeNull()
    expect(container.querySelector('.graph')).toBeNull()
    await act(async () => {
      tab('Source').click()
    })
    expect(container.querySelector('.detail')).not.toBeNull()
    expect(container.querySelector('.explorer')).toBeNull()
  })

  it('draws the declaration picked from the explorer', async () => {
    const container = await render()
    await act(async () => {
      [...container.querySelectorAll<HTMLButtonElement>('.tabs button')]
        .find((tab) => tab.textContent === 'Declarations')!
        .click()
    })
    const target = [...container.querySelectorAll<HTMLButtonElement>('.declarations button')].find(
      (button) => button.textContent?.endsWith('Fixture.Stock'),
    )
    await act(async () => {
      target!.click()
    })
    expect(container.querySelector('.graph')).not.toBeNull()
    expect(
      [...container.querySelectorAll('.react-flow__node')].map((node) => node.textContent).join(' '),
    ).toContain('Stock')
  })
})
