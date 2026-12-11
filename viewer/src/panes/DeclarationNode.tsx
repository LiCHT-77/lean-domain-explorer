import { Handle, Position, type NodeProps, type Node } from '@xyflow/react'
import type { DeclNode } from '../../../core/types'
import { TONE } from '../../../core/kinds'
import { FocusIcon } from './icons'

export type DeclarationNodeData = {
  node: DeclNode
  focused: boolean
  onFocus: (id: string) => void
}

export type ModuleNodeData = { label: string; count: number }

export function DeclarationNode({ data }: NodeProps<Node<DeclarationNodeData>>) {
  const { node } = data
  return (
    <div className="declaration-node" data-tone={TONE[node.kind]} title={node.id}>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <span className="declaration-node-name">{node.name}</span>
      <span className="declaration-node-kind">{node.kind}</span>
      <button
        type="button"
        className="declaration-node-focus"
        title={data.focused ? 'Already the focus' : `Explore from ${node.id}`}
        onClick={(event) => {
          event.stopPropagation()
          data.onFocus(node.id)
        }}
      >
        <FocusIcon />
      </button>
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </div>
  )
}

export function ModuleNode({ data }: NodeProps<Node<ModuleNodeData>>) {
  return (
    <div className="module-node">
      <span className="module-node-label">{data.label}</span>
      <span className="module-node-count">{data.count}</span>
    </div>
  )
}
