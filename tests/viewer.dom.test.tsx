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

describe('viewer', () => {
  beforeEach(() => {
    viewportWidth = 1400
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
