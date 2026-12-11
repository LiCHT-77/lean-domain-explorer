import { useMemo } from 'react'
import type { DeclNode, DomainGraph } from '../../../core/types'
import { TONE, edgeSummary } from '../../../core/kinds'
import { incident, type Collapsed, type ViewEdge } from '../../../core/view'
import { FocusIcon } from './icons'

interface Props {
  graph: DomainGraph
  collapsed: Collapsed
  selected: string | null
  focus: string | null
  onSelect: (id: string) => void
  onFocus: (id: string) => void
  onHelp: () => void
  canOpenInEditor: boolean
  onOpenInEditor: (path: string, line: number) => void
}

function EdgeList({
  title,
  empty,
  edges,
  side,
  onSelect,
}: {
  title: string
  empty: string
  edges: ReadonlyArray<ViewEdge>
  side: 'target' | 'source'
  onSelect: (id: string) => void
}) {
  return (
    <section>
      <h3>
        {title} <span className="meta">{edges.length}</span>
      </h3>
      {edges.length === 0 ? (
        <p className="meta">{empty}</p>
      ) : (
        <ul className="edges">
          {edges.map((edge) => (
            <li key={`${edge.source}->${edge.target}`}>
              <button type="button" onClick={() => onSelect(edge[side])}>
                {edge[side]}
              </button>
              <span className="meta">{edgeSummary(edge.kinds)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** What a reader sees before picking anything: the shape of the project. */
function Overview({
  graph,
  collapsed,
  onSelect,
  onHelp,
}: {
  graph: DomainGraph
  collapsed: Collapsed
  onSelect: (id: string) => void
  onHelp: () => void
}) {
  const entry = useMemo(() => {
    const index = new Map(graph.nodes.map((node) => [node.id, node]))
    return [...collapsed.into.entries()]
      .map(([id, from]) => ({ node: index.get(id) as DeclNode, count: from.size }))
      .filter((candidate) => candidate.node !== undefined && !candidate.node.isInternal)
      .sort((a, b) => b.count - a.count || (a.node.id < b.node.id ? -1 : 1))
      .slice(0, 8)
  }, [graph, collapsed])

  const modules = useMemo(() => {
    const counted = new Map<string, number>()
    for (const node of graph.nodes) {
      if (node.isInternal) continue
      counted.set(node.module, (counted.get(node.module) ?? 0) + 1)
    }
    return [...counted.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
  }, [graph])

  return (
    <aside className="pane detail">
      <header>
        <h2>{graph.projectName}</h2>
        <p className="meta">
          Pick a declaration to read its Lean source, or double-click one in the graph to explore
          from it.
        </p>
      </header>

      <section>
        <h3>Most depended on</h3>
        <ul className="edges">
          {entry.map(({ node, count }) => (
            <li key={node.id}>
              <button type="button" onClick={() => onSelect(node.id)}>
                <span className="tag" data-tone={TONE[node.kind]}>
                  {node.kind}
                </span>{' '}
                {node.id}
              </button>
              <span className="meta">{count} refs</span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Modules</h3>
        <ul className="edges">
          {modules.map(([module, count]) => (
            <li key={module}>
              <span>{module}</span>
              <span className="meta">{count}</span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3>Keyboard</h3>
        <ul className="shortcuts">
          <li>
            <kbd>/</kbd> <span className="meta">search</span>
          </li>
          <li>
            <span>
              <kbd>⌘</kbd>
              <kbd>K</kbd>
            </span>{' '}
            <span className="meta">jump to a declaration</span>
          </li>
          <li>
            <kbd>F</kbd> <span className="meta">explore from the selection</span>
          </li>
        </ul>
        <button type="button" className="link-button" onClick={onHelp}>
          every shortcut and the matching command
        </button>
      </section>
    </aside>
  )
}

export function DetailPane({
  graph,
  collapsed,
  selected,
  focus,
  onSelect,
  onFocus,
  onHelp,
  canOpenInEditor,
  onOpenInEditor,
}: Props) {
  const node = useMemo(
    () => graph.nodes.find((candidate) => candidate.id === selected) ?? null,
    [graph, selected],
  )
  const links = useMemo(
    () => (selected === null ? null : incident(collapsed, selected)),
    [collapsed, selected],
  )

  if (node === null || links === null) {
    return <Overview graph={graph} collapsed={collapsed} onSelect={onSelect} onHelp={onHelp} />
  }

  return (
    <aside className="pane detail">
      <header className="detail-header">
        <div className="detail-title">
          <span className="tag" data-tone={TONE[node.kind]}>
            {node.kind}
          </span>
          <button
            type="button"
            className={focus === node.id ? 'toggle active' : 'toggle'}
            onClick={() => onFocus(node.id)}
            title="Explore from this declaration (F)"
          >
            <FocusIcon /> explore from here
          </button>
        </div>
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
                <code className="field-name">{field.name}</code>
                <code className="field-type">{field.type}</code>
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
            <p className="source-where">
              <span className="meta">
                {node.source.path}:{node.source.lineStart}–{node.source.lineEnd}
              </span>
              {canOpenInEditor && (
                <button
                  type="button"
                  className="toggle"
                  title="Open this declaration in your editor (E)"
                  onClick={() =>
                    onOpenInEditor(
                      (node.source as { path: string }).path,
                      (node.source as { lineStart: number }).lineStart,
                    )
                  }
                >
                  open in editor
                </button>
              )}
            </p>
            <pre className="source">{node.source.text}</pre>
          </>
        )}
      </section>

      <EdgeList
        title="Depends on"
        empty="Nothing in this project."
        edges={links.dependencies}
        side="target"
        onSelect={onSelect}
      />
      <EdgeList
        title="Referenced by"
        empty="Nothing refers to it yet."
        edges={links.dependents}
        side="source"
        onSelect={onSelect}
      />
    </aside>
  )
}
