import { useMemo, useState } from 'react'
import {
  DECL_KINDS,
  DOMAIN_EDGE_KINDS,
  EDGE_KINDS,
  type DeclKind,
  type DeclNode,
  type DomainGraph,
  type EdgeKind,
} from '../../../core/types'
import { EDGE_LABELS, TONE } from '../../../core/kinds'
import { searchNodes, type ViewMode, type ViewOptions } from '../../../core/view'

interface Props {
  graph: DomainGraph
  options: ViewOptions
  selected: string | null
  onSelect: (id: string) => void
  onChange: (changes: Partial<ViewOptions>) => void
  onReset: () => void
  onCopyLink: () => void
  copied: boolean
}

function toggle<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}

function groupByModule(nodes: ReadonlyArray<DeclNode>): ReadonlyArray<[string, Array<DeclNode>]> {
  const grouped = new Map<string, Array<DeclNode>>()
  for (const node of nodes) {
    const bucket = grouped.get(node.module)
    if (bucket === undefined) grouped.set(node.module, [node])
    else bucket.push(node)
  }
  return [...grouped.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
}

export function Explorer({
  graph,
  options,
  selected,
  onSelect,
  onChange,
  onReset,
  onCopyLink,
  copied,
}: Props) {
  const [query, setQuery] = useState('')

  const namespaces = useMemo(
    () => [...new Set(graph.nodes.map((node) => node.namespace))].sort(),
    [graph],
  )
  const results = useMemo(() => searchNodes(graph, query, options), [graph, query, options])
  const byModule = useMemo(() => groupByModule(results), [results])
  const shown = useMemo(() => searchNodes(graph, '', options).length, [graph, options])

  const setMode = (mode: ViewMode) =>
    onChange({
      mode,
      edgeKinds: new Set(mode === 'domain' ? DOMAIN_EDGE_KINDS : EDGE_KINDS),
      showInternal: mode === 'dependency',
    })

  return (
    <aside className="pane explorer">
      <header className="explorer-header">
        <h1>{graph.projectName}</h1>
        <p className="meta">
          Lean {graph.leanVersion} · {graph.nodes.length} declarations · {graph.modules.length}{' '}
          modules
        </p>
        <button type="button" className="link-button" onClick={onCopyLink}>
          {copied ? 'link copied' : 'copy link to this view'}
        </button>
      </header>

      <div className="modes" role="tablist">
        {(['domain', 'dependency'] as ReadonlyArray<ViewMode>).map((mode) => (
          <button
            key={mode}
            type="button"
            role="tab"
            aria-selected={options.mode === mode}
            className={options.mode === mode ? 'active' : ''}
            title={
              mode === 'domain'
                ? 'What the domain is made of: no proof bodies, no generated declarations'
                : 'Every dependency Lean records, including proofs and generated declarations'
            }
            onClick={() => setMode(mode)}
          >
            {mode === 'domain' ? 'Domain' : 'Everything'}
          </button>
        ))}
      </div>

      <section className="declarations">
        <div className="search">
          <input
            type="search"
            placeholder="Search declarations    /"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <p className="meta count">
          {results.length} of {graph.nodes.length} declarations
          {shown !== graph.nodes.length && ` · ${graph.nodes.length - shown} hidden by filters`}
        </p>

        {byModule.length === 0 && <p className="meta">No declaration matches.</p>}
        {byModule.map(([module, nodes]) => (
          <div key={module} className="module">
            <h3>
              {module} <span className="meta">{nodes.length}</span>
            </h3>
            <ul>
              {nodes.map((node) => (
                <li key={node.id}>
                  <button
                    type="button"
                    className={selected === node.id ? 'declaration active' : 'declaration'}
                    title={node.signature}
                    onClick={() => onSelect(node.id)}
                  >
                    <span className="tag" data-tone={TONE[node.kind]}>
                      {node.kind}
                    </span>
                    <span className="declaration-id">{node.id}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <section className="filters">
        <h2>Filters</h2>
        <label className="inline">
          <input
            type="checkbox"
            checked={options.showInternal}
            onChange={(event) => onChange({ showInternal: event.target.checked })}
          />
          declarations Lean generated
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={options.showExternal}
            onChange={(event) => onChange({ showExternal: event.target.checked })}
          />
          declarations outside the project
        </label>

        <details>
          <summary>
            Declaration kinds <span className="meta">{options.kinds.size}/{DECL_KINDS.length}</span>
          </summary>
          <div className="chips">
            {DECL_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className={options.kinds.has(kind) ? 'chip active' : 'chip'}
                data-tone={TONE[kind]}
                onClick={() => onChange({ kinds: toggle<DeclKind>(options.kinds, kind) })}
              >
                {kind}
              </button>
            ))}
          </div>
        </details>

        <details>
          <summary>
            Dependency kinds{' '}
            <span className="meta">
              {options.edgeKinds.size}/{EDGE_KINDS.length}
            </span>
          </summary>
          <div className="chips">
            {EDGE_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className={options.edgeKinds.has(kind) ? 'chip active' : 'chip'}
                onClick={() => onChange({ edgeKinds: toggle<EdgeKind>(options.edgeKinds, kind) })}
              >
                {EDGE_LABELS[kind]}
              </button>
            ))}
          </div>
        </details>

        <details>
          <summary>
            Namespaces{' '}
            <span className="meta">
              {options.namespaces.size}/{namespaces.length}
            </span>
          </summary>
          <div className="chips">
            {namespaces.map((namespace) => (
              <button
                key={namespace}
                type="button"
                className={options.namespaces.has(namespace) ? 'chip active' : 'chip'}
                onClick={() => onChange({ namespaces: toggle(options.namespaces, namespace) })}
              >
                {namespace === '' ? '(root)' : namespace}
              </button>
            ))}
          </div>
        </details>

        <button type="button" className="link-button" onClick={onReset}>
          Reset filters
        </button>
      </section>
    </aside>
  )
}
