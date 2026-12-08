import { useMemo, useState } from 'react'
import {
  DECL_KINDS,
  DOMAIN_EDGE_KINDS,
  EDGE_KINDS,
  type DeclKind,
  type DomainGraph,
  type EdgeKind,
} from '../types'
import { searchNodes, type Direction, type ViewMode, type ViewOptions } from '../view'

interface Props {
  graph: DomainGraph
  options: ViewOptions
  selected: string | null
  onSelect: (id: string | null) => void
  onChange: (changes: Partial<ViewOptions>) => void
}

const DEPTHS: ReadonlyArray<number> = [1, 2, 3, 4, Infinity]
const DIRECTIONS: ReadonlyArray<Direction> = ['downstream', 'upstream', 'both']

function toggle<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}

export function Explorer({ graph, options, selected, onSelect, onChange }: Props) {
  const [query, setQuery] = useState('')
  const namespaces = useMemo(
    () => [...new Set(graph.nodes.map((node) => node.namespace))].sort(),
    [graph],
  )
  const results = useMemo(() => searchNodes(graph, query, options), [graph, query, options])
  const byModule = useMemo(() => {
    const grouped = new Map<string, Array<(typeof results)[number]>>()
    for (const node of results) {
      const bucket = grouped.get(node.module)
      if (bucket === undefined) grouped.set(node.module, [node])
      else bucket.push(node)
    }
    return [...grouped.entries()].sort(([a], [b]) => (a < b ? -1 : 1))
  }, [results])

  const setMode = (mode: ViewMode) =>
    onChange({
      mode,
      edgeKinds: new Set(mode === 'domain' ? DOMAIN_EDGE_KINDS : EDGE_KINDS),
      showInternal: mode === 'dependency',
    })

  return (
    <aside className="pane explorer">
      <header>
        <h1>{graph.projectName}</h1>
        <p className="meta">
          Lean {graph.leanVersion} · {graph.nodes.length} declarations · {graph.edges.length}{' '}
          dependencies
        </p>
        <p className="meta">source {graph.sourceDigest}</p>
      </header>

      <section>
        <div className="modes">
          {(['domain', 'dependency'] as ReadonlyArray<ViewMode>).map((mode) => (
            <button
              key={mode}
              className={options.mode === mode ? 'active' : ''}
              onClick={() => setMode(mode)}
            >
              {mode === 'domain' ? 'Domain view' : 'Dependency view'}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2>Exploration</h2>
        <label>
          Focus
          <span className="focus">
            {options.focus ?? 'whole project'}
            {options.focus !== null && (
              <button onClick={() => onChange({ focus: null })} title="Show the whole project">
                clear
              </button>
            )}
          </span>
        </label>
        <label>
          Depth
          <select
            value={String(options.depth)}
            onChange={(event) => onChange({ depth: Number(event.target.value) })}
          >
            {DEPTHS.map((depth) => (
              <option key={String(depth)} value={String(depth)}>
                {depth === Infinity ? 'all' : depth}
              </option>
            ))}
          </select>
        </label>
        <label>
          Direction
          <select
            value={options.direction}
            onChange={(event) => onChange({ direction: event.target.value as Direction })}
          >
            {DIRECTIONS.map((direction) => (
              <option key={direction} value={direction}>
                {direction}
              </option>
            ))}
          </select>
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={options.showInternal}
            onChange={(event) => onChange({ showInternal: event.target.checked })}
          />
          generated declarations
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={options.showExternal}
            onChange={(event) => onChange({ showExternal: event.target.checked })}
          />
          declarations outside the project
        </label>
      </section>

      <details>
        <summary>Declaration kinds</summary>
        {DECL_KINDS.map((kind) => (
          <label key={kind} className="inline">
            <input
              type="checkbox"
              checked={options.kinds.has(kind)}
              onChange={() => onChange({ kinds: toggle<DeclKind>(options.kinds, kind) })}
            />
            {kind}
          </label>
        ))}
      </details>

      <details>
        <summary>Dependency kinds</summary>
        {EDGE_KINDS.map((kind) => (
          <label key={kind} className="inline">
            <input
              type="checkbox"
              checked={options.edgeKinds.has(kind)}
              onChange={() => onChange({ edgeKinds: toggle<EdgeKind>(options.edgeKinds, kind) })}
            />
            {kind}
          </label>
        ))}
      </details>

      <details>
        <summary>Namespaces</summary>
        {namespaces.map((namespace) => (
          <label key={namespace} className="inline">
            <input
              type="checkbox"
              checked={options.namespaces.has(namespace)}
              onChange={() => onChange({ namespaces: toggle(options.namespaces, namespace) })}
            />
            {namespace === '' ? '(root)' : namespace}
          </label>
        ))}
      </details>

      <section className="declarations">
        <h2>Declarations</h2>
        <input
          type="search"
          placeholder="search by name"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {byModule.map(([module, nodes]) => (
          <div key={module} className="module">
            <h3>{module}</h3>
            <ul>
              {nodes.map((node) => (
                <li key={node.id}>
                  <button
                    className={selected === node.id ? 'active' : ''}
                    onClick={() => onSelect(node.id)}
                  >
                    <span className={`tag ${node.kind}`}>{node.kind}</span>
                    {node.id}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </aside>
  )
}
