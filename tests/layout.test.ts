import { describe, expect, it } from 'vitest'
import { layout, type Box } from '../viewer/src/layout'
import { buildView, domainViewOptions } from '../viewer/src/view'
import { loadGraph } from './graph'

const graph = loadGraph()
const options = domainViewOptions(graph)
const whole = buildView(graph, { ...options, focus: null })
const everything = buildView(graph, {
  ...options,
  focus: null,
  showInternal: true,
  edgeKinds: new Set(['type_dependency', 'value_dependency', 'statement_dependency']),
})

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function overlapping(boxes: ReadonlyArray<Box>): number {
  let count = 0
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      if (overlaps(boxes[i] as Box, boxes[j] as Box)) count += 1
    }
  }
  return count
}

describe('graph layout', () => {
  it('places every declaration the view draws, inside the canvas', () => {
    const placed = layout(whole, true)
    expect(placed.nodes.size).toBe(whole.nodes.length)
    for (const box of placed.nodes.values()) {
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(placed.width)
      expect(box.y + box.height).toBeLessThanOrEqual(placed.height)
    }
  })

  it('never overlaps two declarations', { timeout: 120_000 }, () => {
    expect(overlapping([...layout(whole, true).nodes.values()])).toBe(0)
    expect(overlapping([...layout(whole, false).nodes.values()])).toBe(0)
    expect(overlapping([...layout(everything, true).nodes.values()])).toBe(0)
  })

  it('fills a pane instead of a ribbon, however large the graph', { timeout: 120_000 }, () => {
    for (const view of [whole, everything]) {
      for (const grouped of [true, false]) {
        const placed = layout(view, grouped)
        expect(placed.width / placed.height).toBeLessThan(4)
        expect(placed.width / placed.height).toBeGreaterThan(0.25)
      }
    }
  })

  it('wraps declarations with no drawn dependency into a grid', () => {
    const loose = buildView(graph, { ...options, focus: null, edgeKinds: new Set() })
    expect(loose.nodes).toHaveLength(29)
    expect(loose.edges).toEqual([])
    const placed = layout(loose, false)
    const rows = new Set([...placed.nodes.values()].map((box) => box.y))
    expect(rows.size).toBeGreaterThan(3)
    expect(placed.width / placed.height).toBeLessThan(4)
  })

  it('draws one labelled box per module, holding its declarations', () => {
    const placed = layout(whole, true)
    const modules = new Set(whole.nodes.map((node) => node.module))
    expect(placed.groups.map((group) => group.id).sort()).toEqual([...modules].sort())
    expect(placed.groups.reduce((sum, group) => sum + group.count, 0)).toBe(whole.nodes.length)
    expect(overlapping(placed.groups)).toBe(0)
    for (const node of whole.nodes) {
      const box = placed.nodes.get(node.id) as Box
      const group = placed.groups.find((candidate) => candidate.id === node.module) as Box
      expect(box.x).toBeGreaterThanOrEqual(group.x)
      expect(box.y).toBeGreaterThanOrEqual(group.y)
      expect(box.x + box.width).toBeLessThanOrEqual(group.x + group.width)
      expect(box.y + box.height).toBeLessThanOrEqual(group.y + group.height)
    }
  })

  it('groups nothing when every declaration comes from one module', () => {
    const single = buildView(graph, {
      ...options,
      focus: null,
      namespaces: new Set(['Fixture.Quantity']),
    })
    expect(layout(single, true).groups).toEqual([])
  })

  it('places nothing for an empty view', () => {
    expect(layout({ nodes: [], edges: [] }, true)).toEqual({
      nodes: new Map(),
      groups: [],
      width: 0,
      height: 0,
    })
  })
})
