import { describe, expect, it } from 'vitest'
import { DECL_KINDS, DOMAIN_EDGE_KINDS, EDGE_KINDS } from '../viewer/src/types'
import {
  buildView,
  collapse,
  domainViewOptions,
  incident,
  searchNodes,
} from '../viewer/src/view'
import { loadGraph } from './graph'

const graph = loadGraph()
const domain = domainViewOptions(graph)

describe('the view the viewer opens with', () => {
  it('starts in the domain view, two hops downstream', () => {
    expect(domain).toEqual({
      mode: 'domain',
      focus: null,
      depth: 2,
      direction: 'downstream',
      kinds: new Set(DECL_KINDS),
      edgeKinds: new Set(DOMAIN_EDGE_KINDS),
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

describe('dependency view', () => {
  const dependency = {
    ...domain,
    mode: 'dependency' as const,
    edgeKinds: new Set(EDGE_KINDS),
    showInternal: true,
  }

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
