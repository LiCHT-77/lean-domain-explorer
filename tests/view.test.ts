import { describe, expect, it } from 'vitest'
import { DECL_KINDS } from '../viewer/src/types'
import {
  LENSES,
  buildView,
  collapse,
  incident,
  lensFilters,
  lensOf,
  openingOptions,
  searchNodes,
  type LensName,
} from '../viewer/src/view'
import { loadGraph } from './graph'

const graph = loadGraph()
const domain = openingOptions(graph)

const through = (name: LensName) => {
  const view = buildView(graph, { ...domain, ...lensFilters(name), focus: null })
  return {
    nodes: view.nodes.map((node) => node.id),
    edges: view.edges.map((edge) => `${edge.source} -> ${edge.target}`),
  }
}

describe('the view the viewer opens with', () => {
  it('starts in the domain view, two hops downstream', () => {
    expect(domain).toEqual({
      focus: null,
      depth: 2,
      direction: 'downstream',
      kinds: new Set(DECL_KINDS),
      edgeKinds: new Set(LENSES.domain.edgeKinds),
      namespaces: new Set(graph.nodes.map((node) => node.namespace)),
      showInternal: false,
      showExternal: false,
    })
    expect(domain.edgeKinds.has('proof_dependency')).toBe(false)
  })

  it('searches the shown declarations by name', () => {
    expect(searchNodes(graph, 'preserves', domain).map((node) => node.id)).toEqual([
      'Fixture.pay_preserves_lines',
      'Fixture.release_preserves_on_hand',
      'Fixture.reserve_preserves_on_hand',
    ])
    expect(searchNodes(graph, 'STOCK.RES', domain).map((node) => node.id)).toEqual([
      'Fixture.Stock.reserve',
    ])
    expect(searchNodes(graph, 'Stock.mk', domain)).toEqual([])
    expect(searchNodes(graph, '', domain)).toHaveLength(29)
  })
})

describe('domain view', () => {
  it('hides the declarations Lean generated', () => {
    const view = buildView(graph, { ...domain, focus: null })
    expect(view.nodes).toHaveLength(29)
    expect(view.nodes.filter((node) => node.isInternal)).toEqual([])
  })

  it('never draws a dependency that exists only inside a proof', () => {
    const view = buildView(graph, { ...domain, focus: null })
    expect(view.edges.flatMap((edge) => edge.kinds)).not.toContain('proof_dependency')
    expect(
      view.edges.some(
        (edge) =>
          edge.source === 'Fixture.available_le_total' &&
          edge.target === 'Fixture.stockLedgerIsConsistent',
      ),
    ).toBe(false)
  })

  it('attributes a dependency on a projection to the structure it projects', () => {
    const view = buildView(graph, { ...domain, focus: 'Fixture.Order.isCancellable', depth: 1 })
    const edge = view.edges.find((candidate) => candidate.target === 'Fixture.Order')
    expect(edge?.kinds).toEqual(['type_dependency', 'value_dependency'])
    expect(view.nodes.map((node) => node.id)).toEqual([
      'Fixture.Order',
      'Fixture.Order.isCancellable',
      'Fixture.OrderStatus',
      'Fixture.OrderStatus.canTransition',
    ])
  })

  it('grows the neighbourhood with the depth', () => {
    const ids = (depth: number) =>
      new Set(
        buildView(graph, { ...domain, focus: 'Fixture.available_le_total', depth }).nodes.map(
          (node) => node.id,
        ),
      )
    const near = ids(1)
    const far = ids(2)
    expect([...near].every((id) => far.has(id))).toBe(true)
    expect(far.size).toBeGreaterThan(near.size)
  })

  it('walks upstream to the theorems that constrain a definition', () => {
    const view = buildView(graph, {
      ...domain,
      focus: 'Fixture.Stock.available',
      direction: 'upstream',
      depth: 1,
    })
    expect(view.nodes.map((node) => node.id)).toEqual([
      'Fixture.Stock.available',
      'Fixture.Stock.reserve',
      'Fixture.available_le_total',
    ])
  })

  it('reports what a declaration depends on and what refers to it', () => {
    const links = incident(collapse(graph, domain), 'Fixture.Stock')
    expect(links.dependencies.map((edge) => edge.target)).toEqual([
      'Fixture.Quantity',
      'Fixture.SkuId',
    ])
    expect(links.dependents.map((edge) => edge.source)).toContain('Fixture.Stock.reserve')
  })
})

describe('a lens, which is the question the reader is asking', () => {
  it('answers how the entities relate, and leaves out what the domain does', () => {
    expect(through('structure')).toEqual({
      nodes: [
        'Fixture.Order',
        'Fixture.OrderId',
        'Fixture.OrderLine',
        'Fixture.OrderStatus',
        'Fixture.Payment',
        'Fixture.Quantity',
        'Fixture.Reservation',
        'Fixture.SkuId',
        'Fixture.Stock',
      ],
      edges: [
        'Fixture.Order -> Fixture.OrderId',
        'Fixture.Order -> Fixture.OrderLine',
        'Fixture.Order -> Fixture.OrderStatus',
        'Fixture.OrderLine -> Fixture.Quantity',
        'Fixture.OrderLine -> Fixture.SkuId',
        'Fixture.Payment -> Fixture.OrderId',
        'Fixture.Reservation -> Fixture.OrderId',
        'Fixture.Reservation -> Fixture.Quantity',
        'Fixture.Reservation -> Fixture.SkuId',
        'Fixture.Stock -> Fixture.Quantity',
        'Fixture.Stock -> Fixture.SkuId',
      ],
    })
  })

  it('answers what operates on what, and leaves out the entities', () => {
    const behaviour = through('behaviour')
    expect(behaviour.nodes).not.toContain('Fixture.Stock')
    expect(behaviour.edges).toEqual([
      'Fixture.Order.isCancellable -> Fixture.OrderStatus.canTransition',
      'Fixture.Order.pay -> Fixture.Order.transition',
      'Fixture.Order.transition -> Fixture.OrderStatus.canTransition',
      'Fixture.Stock.release -> Fixture.Quantity.sub',
      'Fixture.Stock.reserve -> Fixture.Quantity.add',
      'Fixture.Stock.reserve -> Fixture.Stock.available',
    ])
  })

  it('answers what the domain guarantees, from every claim including an axiom', () => {
    expect(through('rules').edges).toEqual([
      'Fixture.available_le_total -> Fixture.Stock',
      'Fixture.available_le_total -> Fixture.Stock.available',
      'Fixture.available_le_total -> Fixture.Stock.totalUnits',
      'Fixture.cancelled_is_terminal -> Fixture.OrderStatus',
      'Fixture.cancelled_is_terminal -> Fixture.OrderStatus.canTransition',
      'Fixture.pay_preserves_lines -> Fixture.Order',
      'Fixture.pay_preserves_lines -> Fixture.Order.pay',
      'Fixture.pay_preserves_lines -> Fixture.OrderLine',
      'Fixture.pay_preserves_lines -> Fixture.Payment',
      'Fixture.release_preserves_on_hand -> Fixture.Quantity',
      'Fixture.release_preserves_on_hand -> Fixture.Stock',
      'Fixture.release_preserves_on_hand -> Fixture.Stock.release',
      'Fixture.reserve_preserves_on_hand -> Fixture.Quantity',
      'Fixture.reserve_preserves_on_hand -> Fixture.Stock',
      'Fixture.reserve_preserves_on_hand -> Fixture.Stock.reserve',
      'Fixture.stockLedgerIsConsistent -> Fixture.Quantity',
      'Fixture.stockLedgerIsConsistent -> Fixture.Stock',
      'Fixture.transition_respects_rules -> Fixture.Order',
      'Fixture.transition_respects_rules -> Fixture.Order.transition',
      'Fixture.transition_respects_rules -> Fixture.OrderStatus',
      'Fixture.transition_respects_rules -> Fixture.OrderStatus.canTransition',
    ])
  })

  it('names the lens a set of filters answers, and nothing once they are edited', () => {
    expect(lensOf(domain)).toBe('domain')
    expect(lensOf({ ...domain, ...lensFilters('structure') })).toBe('structure')
    expect(lensOf({ ...domain, showInternal: true })).toBeNull()
  })
})

describe('dependency view', () => {
  const dependency = { ...domain, ...lensFilters('everything') }

  it('shows the generated declarations and the proof dependencies', () => {
    const view = buildView(graph, { ...dependency, focus: null })
    expect(view.nodes).toHaveLength(graph.nodes.length)
    expect(view.edges.flatMap((edge) => edge.kinds)).toContain('proof_dependency')
  })

  it('is built from the same extracted data as the domain view', () => {
    const shown = new Set(buildView(graph, { ...dependency, focus: null }).nodes.map((n) => n.id))
    for (const node of buildView(graph, { ...domain, focus: null }).nodes) {
      expect(shown.has(node.id)).toBe(true)
    }
  })
})
