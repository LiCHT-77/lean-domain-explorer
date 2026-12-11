import { describe, expect, it } from 'vitest'
import { diffGraphs, renderDiffMarkdown, summarize, summaryLine, DIFF_MARKER } from '../core/diff'
import type { DomainGraph } from '../core/types'
import { loadGraph, makeGraph } from './graph'

const graph = loadGraph()

function without(id: string): DomainGraph {
  return { ...graph, nodes: graph.nodes.filter((node) => node.id !== id) }
}

function edited(id: string, changes: Record<string, unknown>): DomainGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (node.id === id ? { ...node, ...changes } : node)),
  }
}

describe('diffGraphs', () => {
  it('finds nothing between a graph and itself', () => {
    expect(diffGraphs(graph, graph)).toEqual([])
    expect(summarize([])).toEqual({
      added: 0,
      removed: 0,
      changed: 0,
      dependenciesAdded: 0,
      dependenciesRemoved: 0,
    })
  })

  it('reports a declaration that appeared, with the signature a reviewer reads', () => {
    expect(diffGraphs(without('Fixture.Payment.isSettled'), graph)).toEqual([
      {
        change: 'added',
        declaration: 'Fixture.Payment.isSettled',
        kind: 'predicate',
        module: 'Fixture.Payment',
        signature: 'Fixture.Payment.isSettled (p : Fixture.Payment) : Prop',
      },
    ])
  })

  it('reports a declaration that went away', () => {
    const changes = diffGraphs(graph, without('Fixture.Payment.isSettled'))
    expect(changes.map((change) => change.change)).toEqual(['removed'])
  })

  it('reports a changed signature, a changed kind and a move', () => {
    expect(
      diffGraphs(edited('Fixture.Quantity.add', { signature: 'old' }), graph).map((c) => c.change),
    ).toEqual(['signature'])
    expect(
      diffGraphs(edited('Fixture.Quantity.add', { kind: 'theorem' }), graph).map((c) => c.change),
    ).toEqual(['kind'])
    expect(diffGraphs(edited('Fixture.Stock', { module: 'Fixture.Core' }), graph)).toEqual([
      {
        change: 'moved',
        declaration: 'Fixture.Stock',
        before: 'Fixture.Core',
        after: 'Fixture.Inventory',
      },
    ])
  })

  it('reports a dependency that appeared, with the kinds it carries', () => {
    const before = {
      ...graph,
      edges: graph.edges.filter((edge) => edge.source !== 'Fixture.Order.pay'),
    }
    const changes = diffGraphs(before, graph)
    expect(changes).toContainEqual({
      change: 'dependency-added',
      declaration: 'Fixture.Order.pay',
      target: 'Fixture.Payment',
      edges: ['type_dependency', 'value_dependency'],
    })
    expect(changes.every((change) => change.change === 'dependency-added')).toBe(true)
  })

  it('reports a dependency that went away', () => {
    const chain = makeGraph(
      [{ id: 'A' }, { id: 'B' }],
      [{ source: 'A', target: 'B' }],
    )
    expect(diffGraphs(chain, makeGraph([{ id: 'A' }, { id: 'B' }], []))).toEqual([
      { change: 'dependency-removed', declaration: 'A', target: 'B' },
    ])
  })

  it('ignores a dependency that only the proof body carried', () => {
    const before = {
      ...graph,
      edges: graph.edges.filter((edge) => edge.kind !== 'proof_dependency'),
    }
    expect(diffGraphs(before, graph)).toEqual([])
  })
})

describe('renderDiffMarkdown', () => {
  it('says so plainly when nothing changed', () => {
    const body = renderDiffMarkdown([], graph, graph)
    expect(body).toContain(DIFF_MARKER)
    expect(body).toContain('No change to the domain surface.')
  })

  it('sections the changes a pull request comment needs', () => {
    const before = without('Fixture.Payment.isSettled')
    const body = renderDiffMarkdown(diffGraphs(before, graph), before, graph)
    expect(body).toContain('## Domain surface of Fixture')
    expect(body).toContain('### Added (1)')
    expect(body).toContain('- `predicate Fixture.Payment.isSettled (p : Fixture.Payment) : Prop` in `Fixture.Payment`')
    expect(body).not.toContain('### Removed')
  })

  it('mentions a toolchain change, which can explain the rest', () => {
    expect(renderDiffMarkdown([], { ...graph, leanVersion: '4.34.0' }, graph)).toContain(
      'Lean 4.34.0 → 4.35.0.',
    )
  })
})

describe('summaryLine', () => {
  it('is one line a reviewer can read in a status check', () => {
    expect(summaryLine(summarize(diffGraphs(without('Fixture.Stock'), graph)))).toBe(
      '1 added, 0 removed, 0 changed, 8 dependency changes',
    )
  })
})
