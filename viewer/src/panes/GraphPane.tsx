import { useMemo } from 'react'
import { Background, Controls, MiniMap, ReactFlow, type Edge, type Node } from '@xyflow/react'
import { NODE_HEIGHT, NODE_WIDTH, layout } from '../layout'
import type { View } from '../view'

interface Props {
  view: View
  selected: string | null
  onSelect: (id: string | null) => void
}

export function GraphPane({ view, selected, onSelect }: Props) {
  const { nodes, edges } = useMemo(() => {
    const placements = layout(view)
    const flowNodes: Array<Node> = view.nodes.map((node) => ({
      id: node.id,
      position: placements.get(node.id) ?? { x: 0, y: 0 },
      data: { label: `${node.name}\n${node.kind}` },
      className: `flow-node ${node.kind}${selected === node.id ? ' selected' : ''}`,
      style: { width: NODE_WIDTH, height: NODE_HEIGHT },
      connectable: false,
    }))
    const flowEdges: Array<Edge> = view.edges.map((edge) => {
      const touched = selected !== null && (edge.source === selected || edge.target === selected)
      return {
        id: `${edge.source}->${edge.target}`,
        source: edge.source,
        target: edge.target,
        label: edge.kinds.join(', '),
        className: `flow-edge${touched ? ' touched' : ''}`,
        animated: touched,
        style: { strokeWidth: touched ? 2 : 1 },
      }
    })
    return { nodes: flowNodes, edges: flowEdges }
  }, [view, selected])

  return (
    <section className="pane graph">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        minZoom={0.05}
        nodesDraggable={false}
        onNodeClick={(_, node) => onSelect(node.id)}
        onPaneClick={() => onSelect(null)}
      >
        <Background />
        <Controls />
        <MiniMap pannable zoomable />
      </ReactFlow>
      <footer className="meta">
        {view.nodes.length} declarations · {view.edges.length} edges shown
      </footer>
    </section>
  )
}
