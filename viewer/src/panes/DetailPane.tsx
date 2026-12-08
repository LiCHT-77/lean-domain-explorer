import { useMemo } from 'react'
import type { DomainGraph } from '../types'
import { incident, type Collapsed, type ViewEdge } from '../view'

interface Props {
  graph: DomainGraph
  collapsed: Collapsed
  selected: string | null
  onSelect: (id: string | null) => void
}

function EdgeList({
  title,
  edges,
  side,
  onSelect,
}: {
  title: string
  edges: ReadonlyArray<ViewEdge>
  side: 'target' | 'source'
  onSelect: (id: string) => void
}) {
  return (
    <section>
      <h3>
        {title} ({edges.length})
      </h3>
      <ul className="edges">
        {edges.map((edge) => (
          <li key={`${edge.source}->${edge.target}`}>
            <button onClick={() => onSelect(edge[side])}>{edge[side]}</button>
            <span className="meta">{edge.kinds.join(', ')}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function DetailPane({ graph, collapsed, selected, onSelect }: Props) {
  const node = useMemo(
    () => graph.nodes.find((candidate) => candidate.id === selected) ?? null,
    [graph, selected],
  )
  const links = useMemo(
    () => (selected === null ? null : incident(collapsed, selected)),
    [collapsed, selected],
  )

  if (node === null || links === null) {
    return (
      <aside className="pane detail">
        <p className="meta">Select a declaration to read its Lean source.</p>
      </aside>
    )
  }

  return (
    <aside className="pane detail">
      <header>
        <span className={`tag ${node.kind}`}>{node.kind}</span>
        <h2>{node.id}</h2>
        <p className="meta">{node.module}</p>
      </header>

      <pre className="signature">{node.signature}</pre>

      {node.fields.length > 0 && (
        <section>
          <h3>Fields</h3>
          <ul className="fields">
            {node.fields.map((field) => (
              <li key={field.name}>
                <code>{field.name}</code> : <code>{field.type}</code>
              </li>
            ))}
          </ul>
        </section>
      )}

      {node.constructors.length > 1 && (
        <section>
          <h3>Constructors</h3>
          <ul className="fields">
            {node.constructors.map((constructor) => (
              <li key={constructor.name}>
                <code>{constructor.signature}</code>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h3>Source</h3>
        {node.source === null ? (
          <p className="meta">Lean records no source range for this declaration.</p>
        ) : (
          <>
            <p className="meta">
              {node.source.path}:{node.source.lineStart}–{node.source.lineEnd}
            </p>
            <pre className="source">{node.source.text}</pre>
          </>
        )}
      </section>

      <EdgeList title="Depends on" edges={links.dependencies} side="target" onSelect={onSelect} />
      <EdgeList title="Referenced by" edges={links.dependents} side="source" onSelect={onSelect} />
    </aside>
  )
}
