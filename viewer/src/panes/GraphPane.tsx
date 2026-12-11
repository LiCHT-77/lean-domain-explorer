import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react'
import { layout, type Box } from '../layout'
import { EDGE_TONE, TONE, TONE_LABELS, edgeSummary, type Tone } from '../../../core/kinds'
import type { DeclNode } from '../../../core/types'
import type { View, ViewOptions } from '../../../core/view'
import type { Exploration } from '../../../core/url'
import { DeclarationNode, ModuleNode } from './DeclarationNode'

interface Props {
  view: View
  exploration: Exploration
  trail: ReadonlyArray<string>
  canGoBack: boolean
  onBack: () => void
  onSelect: (id: string | null) => void
  onFocus: (id: string | null) => void
  onOptions: (changes: Partial<ViewOptions>) => void
  onGrouped: (grouped: boolean) => void
  onReset: () => void
}

const nodeTypes = { declaration: DeclarationNode, module: ModuleNode }

const DEPTHS: ReadonlyArray<number> = [1, 2, 3, 4, Infinity]
const TONES: ReadonlyArray<Tone> = ['type', 'value', 'rule', 'proof', 'generated']

const TONE_COLOUR: Record<Tone, string> = {
  type: '#6aa9ff',
  value: '#49c7a6',
  rule: '#b48cff',
  proof: '#f0b05d',
  generated: '#64718a',
}

function shortName(id: string): string {
  return id.split('.').slice(-1)[0] ?? id
}

/** Bring the drawing back into view whenever the drawing or the pane changes. */
function AutoFit({
  signature,
  container,
}: {
  signature: string
  container: RefObject<HTMLDivElement | null>
}) {
  const flow = useReactFlow()
  const fit = useCallback(() => {
    void flow.fitView({ padding: 0.14, duration: 420, maxZoom: 1.1 })
  }, [flow])

  useEffect(() => {
    const frame = requestAnimationFrame(fit)
    return () => cancelAnimationFrame(frame)
  }, [fit, signature])

  useEffect(() => {
    const element = container.current
    if (element === null) return
    let pending = 0
    const observer = new ResizeObserver(() => {
      window.clearTimeout(pending)
      pending = window.setTimeout(fit, 150)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      window.clearTimeout(pending)
    }
  }, [container, fit])

  return null
}

export function GraphPane({
  view,
  exploration,
  trail,
  canGoBack,
  onBack,
  onSelect,
  onFocus,
  onOptions,
  onGrouped,
  onReset,
}: Props) {
  const { options, selected, grouped } = exploration

  const [zoom, setZoom] = useState(1)
  const canvas = useRef<HTMLDivElement>(null)
  const placed = useMemo(() => layout(view, grouped), [view, grouped])

  const related = useMemo(() => {
    if (selected === null) return null
    const near = new Set([selected])
    for (const edge of view.edges) {
      if (edge.source === selected) near.add(edge.target)
      if (edge.target === selected) near.add(edge.source)
    }
    return near
  }, [view, selected])

  const nodes = useMemo<Array<Node>>(() => {
    const groups: Array<Node> = placed.groups.map((group) => ({
      id: `module:${group.id}`,
      type: 'module',
      position: { x: group.x, y: group.y },
      data: { label: group.label, count: group.count },
      width: group.width,
      height: group.height,
      zIndex: 0,
      selectable: false,
      draggable: false,
      focusable: false,
    }))
    const declarations: Array<Node> = view.nodes.map((node: DeclNode) => {
      const box = placed.nodes.get(node.id) as Box
      const dimmed = related !== null && !related.has(node.id)
      return {
        id: node.id,
        type: 'declaration',
        position: { x: box.x, y: box.y },
        data: { node, focused: options.focus === node.id, onFocus },
        className: [
          selected === node.id ? 'is-selected' : '',
          options.focus === node.id ? 'is-focus' : '',
          dimmed ? 'is-dim' : '',
        ]
          .join(' ')
          .trim(),
        width: box.width,
        height: box.height,
        zIndex: dimmed ? 1 : 2,
        draggable: false,
        connectable: false,
      }
    })
    return [...groups, ...declarations]
  }, [placed, view, related, selected, options.focus, onFocus])

  const edges = useMemo<Array<Edge>>(
    () =>
      view.edges.map((edge) => {
        const touched =
          selected !== null && (edge.source === selected || edge.target === selected)
        const tone = EDGE_TONE[edge.kinds[0] ?? 'type_dependency']
        return {
          id: `${edge.source}->${edge.target}`,
          source: edge.source,
          target: edge.target,
          label: touched ? edgeSummary(edge.kinds) : undefined,
          className: `flow-edge${touched ? ' is-touched' : ''}${related !== null && !touched ? ' is-dim' : ''}`,
          style: {
            stroke: TONE_COLOUR[tone],
            strokeWidth: touched ? 2 : 1.2,
            opacity: touched ? 1 : 0.45,
          },
          markerEnd: { type: MarkerType.ArrowClosed, color: TONE_COLOUR[tone], width: 14, height: 14 },
          zIndex: touched ? 3 : 0,
        }
      }),
    [view, selected, related],
  )

  const signature = `${view.nodes.length}:${view.edges.length}:${options.focus}:${grouped}:${placed.width}`

  return (
    <section className="pane graph">
      <div className="graph-toolbar">
        <button
          type="button"
          className="icon"
          onClick={onBack}
          disabled={!canGoBack}
          title="Back (Alt+←)"
        >
          ←
        </button>
        <nav className="breadcrumbs" aria-label="focus trail">
          <button
            type="button"
            className={options.focus === null ? 'crumb active' : 'crumb'}
            onClick={() => onFocus(null)}
          >
            whole project
          </button>
          {trail.map((id) => (
            <button
              key={id}
              type="button"
              className={options.focus === id ? 'crumb active' : 'crumb'}
              title={id}
              onClick={() => onFocus(id)}
            >
              {shortName(id)}
            </button>
          ))}
        </nav>
        <div className="graph-controls">
          {options.focus !== null && (
            <>
              <label className="field">
                depth
                <select
                  value={String(options.depth)}
                  onChange={(event) => onOptions({ depth: Number(event.target.value) })}
                >
                  {DEPTHS.map((depth) => (
                    <option key={String(depth)} value={String(depth)}>
                      {depth === Infinity ? 'all' : depth}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                follow
                <select
                  value={options.direction}
                  onChange={(event) =>
                    onOptions({ direction: event.target.value as ViewOptions['direction'] })
                  }
                >
                  <option value="downstream">what it uses</option>
                  <option value="upstream">what uses it</option>
                  <option value="both">both</option>
                </select>
              </label>
            </>
          )}
          <button
            type="button"
            className={grouped ? 'toggle active' : 'toggle'}
            onClick={() => onGrouped(!grouped)}
            title="Draw a box per module (G)"
          >
            modules
          </button>
        </div>
      </div>

      <div
        className="graph-canvas"
        ref={canvas}
        data-detail={zoom < 0.35 ? 'far' : zoom < 0.72 ? 'mid' : 'near'}
      >
        <ReactFlowProvider>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            minZoom={0.05}
            maxZoom={2}
            nodesDraggable={false}
            nodesConnectable={false}
            zoomOnDoubleClick={false}
            elevateEdgesOnSelect
            onNodeClick={(_, node) => {
              if (node.type === 'declaration') onSelect(node.id)
            }}
            onNodeDoubleClick={(_, node) => {
              if (node.type === 'declaration') onFocus(node.id)
            }}
            onPaneClick={() => onSelect(null)}
            onMove={(_, viewport) => setZoom(viewport.zoom)}
          >
            <AutoFit signature={signature} container={canvas} />
            <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#222a38" />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              style={{ width: 170, height: 118 }}
              maskColor="rgba(10, 13, 18, 0.72)"
              bgColor="#11151c"
              nodeColor={(node) =>
                node.type === 'module'
                  ? '#1b2230'
                  : TONE_COLOUR[TONE[(node.data as { node: DeclNode }).node.kind]]
              }
              nodeStrokeWidth={0}
            />
          </ReactFlow>
        </ReactFlowProvider>

        {view.nodes.length === 0 && (
          <div className="graph-empty">
            <p>Nothing to draw with these filters.</p>
            <button type="button" className="primary" onClick={onReset}>
              Reset the view
            </button>
          </div>
        )}
      </div>

      <footer className="graph-footer">
        <ul className="legend">
          {TONES.map((tone) => (
            <li key={tone}>
              <span className="swatch" style={{ background: TONE_COLOUR[tone] }} />
              {TONE_LABELS[tone]}
            </li>
          ))}
        </ul>
        <span className="meta">
          {view.nodes.length} declarations · {view.edges.length} dependencies
        </span>
      </footer>
    </section>
  )
}
