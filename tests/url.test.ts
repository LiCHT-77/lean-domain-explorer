import { describe, expect, it } from 'vitest'
import { fromQuery, initialExploration, toQuery } from '../viewer/src/url'
import { lensFilters } from '../viewer/src/view'
import { loadGraph } from './graph'

const graph = loadGraph()
const initial = initialExploration(graph)

describe('the link a view writes', () => {
  it('is empty for the view the viewer opens with', () => {
    expect(toQuery(initial, graph)).toBe('')
    expect(fromQuery('', graph)).toEqual(initial)
  })

  it('carries what the reader changed, and nothing else', () => {
    const query = toQuery(
      {
        ...initial,
        selected: 'Fixture.Stock',
        grouped: false,
        options: {
          ...initial.options,
          focus: 'Fixture.Order',
          depth: Infinity,
          direction: 'both',
          showInternal: true,
        },
      },
      graph,
    )
    expect(query).toBe(
      'focus=Fixture.Order&sel=Fixture.Stock&depth=all&dir=both&group=off&internal=on',
    )
  })

  it('restores the view the link was written for', () => {
    const explored = {
      ...initial,
      selected: 'Fixture.Stock.reserve',
      grouped: false,
      options: {
        ...initial.options,
        focus: 'Fixture.Stock',
        depth: 3,
        direction: 'upstream' as const,
        showExternal: true,
        kinds: new Set(['structure' as const, 'theorem' as const]),
        edgeKinds: new Set(['proof_dependency' as const]),
        namespaces: new Set(['Fixture', 'Fixture.Stock']),
      },
    }
    expect(fromQuery(toQuery(explored, graph), graph)).toEqual(explored)
  })

  it('names the lens instead of spelling out the filters it stands for', () => {
    const structure = {
      ...initial,
      options: { ...initial.options, ...lensFilters('structure') },
    }
    expect(toQuery(structure, graph)).toBe('lens=structure')
    expect(fromQuery('lens=structure', graph)).toEqual(structure)
    expect(fromQuery('lens=everything', graph).options.showInternal).toBe(true)
  })

  it('drops a declaration this graph does not have', () => {
    const restored = fromQuery('focus=Other.Thing&sel=Other.Thing', graph)
    expect(restored.options.focus).toBeNull()
    expect(restored.selected).toBeNull()
  })

  it('falls back to the opening view for anything it cannot read', () => {
    expect(
      fromQuery('depth=-3&dir=sideways&lens=fancy&kinds=nonsense&edges=&ns=Nope', graph),
    ).toEqual(initial)
    expect(fromQuery('depth=99', graph).options.depth).toBe(8)
  })
})
