import dagre from '@dagrejs/dagre'
import type { View } from './view'

export const NODE_WIDTH = 240
export const NODE_HEIGHT = 52

export interface Placement {
  x: number
  y: number
}

/** Top-down layered placement: a declaration sits above what it depends on. */
export function layout(view: View): Map<string, Placement> {
  const graph = new dagre.graphlib.Graph()
  graph.setGraph({ rankdir: 'TB', ranksep: 70, nodesep: 24 })
  graph.setDefaultEdgeLabel(() => ({}))
  for (const node of view.nodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT })
  }
  for (const edge of view.edges) {
    graph.setEdge(edge.source, edge.target)
  }
  dagre.layout(graph)
  return new Map(
    view.nodes.map((node) => {
      const placed = graph.node(node.id)
      return [node.id, { x: placed.x - NODE_WIDTH / 2, y: placed.y - NODE_HEIGHT / 2 }]
    }),
  )
}
