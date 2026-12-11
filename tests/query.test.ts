import { describe, expect, it } from 'vitest'
import { toDot, toMermaid } from '../core/export'
import { list, neighbours, path, resolve, show, stats, suggest } from '../core/query'
import { surface } from '../core/surface'
import { buildView, domainViewOptions } from '../core/view'
import { loadGraph, makeGraph } from './graph'

const graph = loadGraph()

describe('stats', () => {
  const summary = stats(graph)

  it('counts the surface and says how much Lean generated', () => {
    expect(summary).toMatchObject({
      project: 'Fixture',
      rootModule: 'Fixture',
      leanVersion: '4.35.0',
      declarations: 29,
      generated: 158,
      modules: 5,
    })
    expect(summary.declarations + summary.generated).toBe(graph.nodes.length)
  })

  it('counts every kind that is there and none that is not', () => {
    expect(summary.byKind).toEqual([
      { kind: 'structure', count: 6 },
      { kind: 'inductive', count: 1 },
      { kind: 'definition', count: 10 },
      { kind: 'abbreviation', count: 2 },
      { kind: 'predicate', count: 3 },
      { kind: 'theorem', count: 6 },
      { kind: 'axiom', count: 1 },
    ])
    expect(summary.byKind.reduce((total, entry) => total + entry.count, 0)).toBe(29)
  })

  it('says which module depends on which', () => {
    expect(summary.byModule).toContainEqual({
      module: 'Fixture.Payment',
      declarations: 3,
      dependsOn: ['Fixture.Core', 'Fixture.Order'],
    })
    expect(summary.byModule.find((entry) => entry.module === 'Fixture.Core')?.dependsOn).toEqual([])
  })

  it('ranks what a change would reach furthest', () => {
    expect(summary.mostDependedOn[0]).toEqual({ declaration: 'Fixture.Quantity', dependents: 14 })
    expect(summary.mostDependedOn.length).toBeLessThanOrEqual(10)
  })

  it('names the axioms, because an axiom is an unchecked assumption', () => {
    expect(summary.axioms).toEqual(['Fixture.stockLedgerIsConsistent'])
  })

  it('lists what nothing refers to, leaving out the proofs', () => {
    expect(summary.orphans).toContain('Fixture.Reservation')
    expect(summary.orphans).not.toContain('Fixture.available_le_total')
    expect(summary.orphans).not.toContain('Fixture.stockLedgerIsConsistent')
  })
})

describe('show', () => {
  it('answers with the shape, the source and both directions of the edges', () => {
    const detail = show(graph, 'Fixture.Order')
    expect(detail).toMatchObject({
      declaration: 'Fixture.Order',
      kind: 'structure',
      module: 'Fixture.Order',
      signature: 'Fixture.Order : Type',
      source: { path: 'Fixture/Order.lean', lineStart: 21 },
    })
    expect(detail?.fields.map((field) => field.name)).toEqual(['id', 'lines', 'status'])
    expect(detail?.dependencies.map((edge) => edge.declaration)).toEqual([
      'Fixture.OrderId',
      'Fixture.OrderLine',
      'Fixture.OrderStatus',
    ])
    expect(detail?.dependents.map((edge) => edge.declaration)).toContain('Fixture.pay_preserves_lines')
  })

  it('answers for a generated name as the declaration it belongs to', () => {
    expect(show(graph, 'Fixture.Order.mk')?.declaration).toBe('Fixture.Order')
    expect(resolve(surface(graph), 'Fixture.Order.status')?.id).toBe('Fixture.Order')
  })

  it('answers null for a name that is not there', () => {
    expect(show(graph, 'Fixture.Nope')).toBeNull()
  })
})

describe('suggest', () => {
  it('offers the near misses a typo deserves', () => {
    expect(suggest(graph, 'Fixture.Ordr')).toEqual([])
    expect(suggest(graph, 'order')).toContain('Fixture.Order')
    expect(suggest(graph, 'Stock')).toContain('Fixture.Stock')
  })
})

describe('list', () => {
  it('filters by kind, module and name', () => {
    expect(list(graph, { kind: ['structure'] }).map((node) => node.id)).toEqual([
      'Fixture.Order',
      'Fixture.OrderLine',
      'Fixture.Payment',
      'Fixture.Quantity',
      'Fixture.Reservation',
      'Fixture.Stock',
    ])
    expect(list(graph, { module: '^Fixture\\.Core$' }).length).toBe(6)
    expect(list(graph, { id: 'canTransition' }).map((node) => node.id)).toEqual([
      'Fixture.OrderStatus.canTransition',
    ])
  })

  it('reaches the generated declarations only when asked', () => {
    expect(list(graph, {}).length).toBe(29)
    expect(list(graph, { generated: true }).length).toBe(187)
  })
})

describe('neighbours', () => {
  it('walks one hop, then all of them', () => {
    expect(neighbours(graph, 'Fixture.Order', 1, 'downstream')).toEqual([
      'Fixture.OrderId',
      'Fixture.OrderLine',
      'Fixture.OrderStatus',
    ])
    expect(neighbours(graph, 'Fixture.Order', Infinity, 'downstream')).toContain('Fixture.Quantity')
  })

  it('walks the other way to answer what a change would break', () => {
    expect(neighbours(graph, 'Fixture.Quantity', Infinity, 'upstream')).toContain(
      'Fixture.transition_respects_rules',
    )
  })

  it('answers null for a name that is not there', () => {
    expect(neighbours(graph, 'Fixture.Nope', 1, 'both')).toBeNull()
  })
})

describe('path', () => {
  it('is the shortest chain, and each step really is an edge', () => {
    const walk = path(graph, 'Fixture.Order', 'Fixture.Quantity') ?? []
    expect(walk).toEqual(['Fixture.Order', 'Fixture.OrderLine', 'Fixture.Quantity'])
    const shown = surface(graph)
    for (let at = 0; at + 1 < walk.length; at += 1)
      expect(shown.dependencies(walk[at] as string)).toContain(walk[at + 1])
  })

  it('is null when the first does not reach the second', () => {
    expect(path(graph, 'Fixture.Quantity', 'Fixture.Order')).toBeNull()
  })
})

describe('diagrams', () => {
  const view = buildView(graph, { ...domainViewOptions(graph), focus: 'Fixture.Order', depth: 1 })

  it('writes Mermaid with one node per declaration and one box per module', () => {
    const mermaid = toMermaid(view, { grouped: true, labels: false })
    expect(mermaid.split('\n')[0]).toBe('flowchart LR')
    expect(mermaid).toContain('subgraph box0["Fixture.Core"]')
    expect(mermaid).toContain('n0["Order<br/>structure"]:::type')
    expect(mermaid.match(/^ {2}n\d+ --> n\d+$/gm)?.length).toBe(view.edges.length)
    expect(mermaid.match(/subgraph/g)?.length).toBe(2)
    expect(mermaid.match(/^ {2}end$/gm)?.length).toBe(2)
  })

  it('labels the edges when asked', () => {
    expect(toMermaid(view, { grouped: false, labels: true })).toContain('-- "type · value · field" -->')
    expect(toMermaid(view, { grouped: false, labels: false })).not.toContain('subgraph')
  })

  it('writes Graphviz with the declaration names as node ids', () => {
    const dot = toDot(view, { grouped: true, labels: false })
    expect(dot.split('\n')[0]).toBe('digraph domain {')
    expect(dot).toContain('"Fixture.Order" -> "Fixture.OrderId";')
    expect(dot.trimEnd().endsWith('}')).toBe(true)
  })

  it('escapes what would otherwise break the output', () => {
    const awkward = makeGraph([{ id: 'A', name: 'say "hi"' }], [])
    const view = buildView(awkward, domainViewOptions(awkward))
    expect(toMermaid(view, { grouped: false, labels: false })).toContain('n0["say #quot;hi#quot;<br/>definition"]')
    expect(toDot(view, { grouped: false, labels: false })).toContain('label="say \\"hi\\"\\ndefinition"')
  })
})
