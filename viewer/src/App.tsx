import { useEffect, useMemo, useState } from 'react'
import type { DomainGraph } from './types'
import { collapse, domainViewOptions, buildView, type ViewOptions } from './view'
import { Explorer } from './panes/Explorer'
import { GraphPane } from './panes/GraphPane'
import { DetailPane } from './panes/DetailPane'

const GRAPH_URL = new URLSearchParams(location.search).get('graph') ?? '/graph.json'

/** Below this width the three panes do not fit side by side. */
const NARROW = '(max-width: 900px)'

type Pane = 'explorer' | 'graph' | 'detail'

const PANE_LABELS: ReadonlyArray<[Pane, string]> = [
  ['explorer', 'Declarations'],
  ['graph', 'Graph'],
  ['detail', 'Source'],
]

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches)
  useEffect(() => {
    const query = window.matchMedia(NARROW)
    const update = () => setNarrow(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return narrow
}

export function App() {
  const [graph, setGraph] = useState<DomainGraph | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [options, setOptions] = useState<ViewOptions | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [pane, setPane] = useState<Pane>('graph')
  const narrow = useNarrow()

  useEffect(() => {
    fetch(GRAPH_URL)
      .then(async (response) => {
        if (!response.ok) throw new Error(`${GRAPH_URL}: ${response.status} ${response.statusText}`)
        return (await response.json()) as DomainGraph
      })
      .then((loaded) => {
        setGraph(loaded)
        setOptions(domainViewOptions(loaded))
      })
      .catch((cause: unknown) => setError(String(cause)))
  }, [])

  const view = useMemo(
    () => (graph === null || options === null ? null : buildView(graph, options)),
    [graph, options],
  )
  const collapsed = useMemo(
    () => (graph === null || options === null ? null : collapse(graph, options)),
    [graph, options],
  )

  if (error !== null) {
    return (
      <main className="startup">
        <h1>Lean Domain Explorer</h1>
        <p className="error">{error}</p>
        <p>
          Generate the graph first: <code>npm run extract</code>
        </p>
      </main>
    )
  }
  if (graph === null || options === null || view === null || collapsed === null) {
    return (
      <main className="startup">
        <p>Loading {GRAPH_URL}…</p>
      </main>
    )
  }

  const update = (changes: Partial<ViewOptions>) => setOptions({ ...options, ...changes })
  const select = (id: string | null) => {
    setSelected(id)
    if (id !== null) update({ focus: id })
  }

  const shows = (candidate: Pane) => !narrow || pane === candidate

  return (
    <div className={narrow ? 'layout narrow' : 'layout'}>
      {narrow && (
        <nav className="tabs">
          {PANE_LABELS.map(([candidate, label]) => (
            <button
              key={candidate}
              className={pane === candidate ? 'active' : ''}
              onClick={() => setPane(candidate)}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      {shows('explorer') && (
        <Explorer
          graph={graph}
          options={options}
          selected={selected}
          onSelect={(id) => {
            select(id)
            setPane('graph')
          }}
          onChange={update}
        />
      )}
      {shows('graph') && <GraphPane view={view} selected={selected} onSelect={select} />}
      {shows('detail') && (
        <DetailPane graph={graph} collapsed={collapsed} selected={selected} onSelect={select} />
      )}
    </div>
  )
}
