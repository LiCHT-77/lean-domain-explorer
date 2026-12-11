import { useCallback, useEffect, useMemo, useState } from 'react'
import type { DomainGraph } from '../../core/types'
import { buildView, collapse } from '../../core/view'
import { fromQuery, initialExploration, toQuery, type Exploration } from '../../core/url'
import { Explorer } from './panes/Explorer'
import { GraphPane } from './panes/GraphPane'
import { DetailPane } from './panes/DetailPane'
import { Palette } from './panes/Palette'
import { Help } from './panes/Help'
import { openInEditor, useGraphUpdates, useSession } from './session'

const GRAPH_PARAM = new URLSearchParams(location.search).get('graph')
const GRAPH_URL = GRAPH_PARAM ?? 'graph.json'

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

function linkFor(exploration: Exploration, graph: DomainGraph): string {
  const query = new URLSearchParams(toQuery(exploration, graph))
  if (GRAPH_PARAM !== null) query.set('graph', GRAPH_PARAM)
  const search = query.toString()
  return `${location.pathname}${search === '' ? '' : `?${search}`}`
}

export function App() {
  const [graph, setGraph] = useState<DomainGraph | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [exploration, setExploration] = useState<Exploration | null>(null)
  const [trail, setTrail] = useState<ReadonlyArray<string>>([])
  const [pushes, setPushes] = useState(0)
  const [pane, setPane] = useState<Pane>('graph')
  const [palette, setPalette] = useState(false)
  const [help, setHelp] = useState(false)
  const [copied, setCopied] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const narrow = useNarrow()
  const session = useSession()

  const announce = useCallback((message: string) => {
    setFlash(message)
    window.setTimeout(() => setFlash(null), 2200)
  }, [])

  useEffect(() => {
    fetch(GRAPH_URL)
      .then(async (response) => {
        if (!response.ok) throw new Error(`${GRAPH_URL}: ${response.status} ${response.statusText}`)
        return (await response.json()) as DomainGraph
      })
      .then((loaded) => {
        const restored = fromQuery(location.search, loaded)
        setGraph(loaded)
        setExploration(restored)
        setTrail(restored.options.focus === null ? [] : [restored.options.focus])
      })
      .catch((cause: unknown) => setError(String(cause)))
  }, [])

  /** The sources changed: take the new graph and keep the reader where they were. */
  const refresh = useCallback(() => {
    fetch(`${GRAPH_URL}?t=${String(Date.now())}`)
      .then(async (response) => (await response.json()) as DomainGraph)
      .then((loaded) => {
        setGraph(loaded)
        setExploration(fromQuery(location.search, loaded))
        setTrail((previous) => previous.filter((id) => loaded.nodes.some((node) => node.id === id)))
        announce(`${loaded.nodes.length} declarations re-extracted`)
      })
      .catch(() => announce('could not re-read the graph'))
  }, [announce])

  useGraphUpdates(session?.live === true, refresh)

  useEffect(() => {
    if (graph === null) return
    const restore = (event: PopStateEvent) => {
      setExploration(fromQuery(location.search, graph))
      setTrail(((event.state as { trail?: ReadonlyArray<string> } | null)?.trail ?? []))
      setPushes((count) => Math.max(count - 1, 0))
    }
    window.addEventListener('popstate', restore)
    return () => window.removeEventListener('popstate', restore)
  }, [graph])

  const navigate = useCallback(
    (next: Exploration, nextTrail: ReadonlyArray<string>) => {
      if (graph === null) return
      setExploration(next)
      setTrail(nextTrail)
      const link = linkFor(next, graph)
      // Clicking the same declaration twice must not cost two steps back.
      if (link === `${location.pathname}${location.search}`) {
        history.replaceState({ trail: nextTrail }, '', link)
        return
      }
      setPushes((count) => count + 1)
      history.pushState({ trail: nextTrail }, '', link)
    },
    [graph],
  )

  const view = useMemo(
    () => (graph === null || exploration === null ? null : buildView(graph, exploration.options)),
    [graph, exploration],
  )
  const collapsed = useMemo(
    () => (graph === null || exploration === null ? null : collapse(graph, exploration.options)),
    [graph, exploration],
  )

  const focusOn = useCallback(
    (id: string | null) => {
      if (exploration === null) return
      const at = id === null ? -1 : trail.indexOf(id)
      const nextTrail = id === null ? [] : at === -1 ? [...trail, id] : trail.slice(0, at + 1)
      navigate(
        {
          ...exploration,
          selected: id ?? exploration.selected,
          options: { ...exploration.options, focus: id },
        },
        nextTrail,
      )
    },
    [exploration, navigate, trail],
  )

  const select = useCallback(
    (id: string | null) => {
      if (exploration === null) return
      navigate({ ...exploration, selected: id }, trail)
    },
    [exploration, navigate, trail],
  )

  /** Selecting something the graph does not draw would point at nothing. */
  const reveal = useCallback(
    (id: string) => {
      if (view === null) return
      if (view.nodes.some((node) => node.id === id)) select(id)
      else focusOn(id)
    },
    [focusOn, select, view],
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing = target !== null && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)
      if ((event.key === 'k' || event.key === 'K') && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        setPalette(true)
        return
      }
      if (event.key === 'Escape') {
        if (help) setHelp(false)
        else if (palette) setPalette(false)
        else select(null)
        return
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) {
        if (event.altKey && event.key === 'ArrowLeft') history.back()
        return
      }
      if (event.key === '/') {
        event.preventDefault()
        setPane('explorer')
        document.querySelector<HTMLInputElement>('.explorer input[type="search"]')?.focus()
      } else if (event.key === 'f' || event.key === 'F') {
        if (exploration?.selected != null) focusOn(exploration.selected)
      } else if (event.key === 'g' || event.key === 'G') {
        if (exploration !== null)
          navigate({ ...exploration, grouped: !exploration.grouped }, trail)
      } else if (event.key === '?') {
        setHelp((open) => !open)
      } else if (event.key === 'e' || event.key === 'E') {
        const source = graph?.nodes.find((node) => node.id === exploration?.selected)?.source
        if (source != null && session?.editor === true)
          void openInEditor(source.path, source.lineStart).then((opened) =>
            announce(opened ? `opened ${source.path}` : 'the editor did not open'),
          )
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [announce, exploration, focusOn, graph, help, navigate, palette, select, session, trail])

  if (error !== null) {
    return (
      <main className="startup">
        <h1>Lean Domain Explorer</h1>
        <p className="error">{error}</p>
        <p>
          Extract the graph first: <code>ldx extract</code>
        </p>
      </main>
    )
  }
  if (graph === null || exploration === null || view === null || collapsed === null) {
    return (
      <main className="startup">
        <div className="spinner" />
        <p className="meta">Loading {GRAPH_URL}…</p>
      </main>
    )
  }

  const onOptions = (changes: Partial<Exploration['options']>) =>
    navigate({ ...exploration, options: { ...exploration.options, ...changes } }, trail)

  const reset = () => navigate(initialExploration(graph), [])

  const copyLink = () => {
    void navigator.clipboard?.writeText(location.href)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  const shows = (candidate: Pane) => !narrow || pane === candidate

  return (
    <div className={narrow ? 'layout narrow' : 'layout'}>
      {narrow && (
        <nav className="tabs">
          {PANE_LABELS.map(([candidate, label]) => (
            <button
              key={candidate}
              type="button"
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
          options={exploration.options}
          selected={exploration.selected}
          onSelect={(id) => {
            reveal(id)
            setPane('graph')
          }}
          onChange={onOptions}
          onReset={reset}
          onCopyLink={copyLink}
          copied={copied}
        />
      )}
      {shows('graph') && (
        <GraphPane
          view={view}
          exploration={exploration}
          trail={trail}
          canGoBack={pushes > 0}
          onBack={() => history.back()}
          onSelect={select}
          onFocus={focusOn}
          onOptions={onOptions}
          onGrouped={(grouped) => navigate({ ...exploration, grouped }, trail)}
          onReset={reset}
        />
      )}
      {shows('detail') && (
        <DetailPane
          graph={graph}
          collapsed={collapsed}
          selected={exploration.selected}
          focus={exploration.options.focus}
          onSelect={reveal}
          onFocus={focusOn}
          onHelp={() => setHelp(true)}
          canOpenInEditor={session?.editor === true}
          onOpenInEditor={(path, line) =>
            void openInEditor(path, line).then((opened) =>
              announce(opened ? `opened ${path}:${String(line)}` : 'the editor did not open'),
            )
          }
        />
      )}
      {flash !== null && <div className="flash">{flash}</div>}
      {help && <Help onClose={() => setHelp(false)} />}
      {palette && (
        <Palette
          graph={graph}
          options={exploration.options}
          onPick={(id) => {
            setPalette(false)
            focusOn(id)
            setPane('graph')
          }}
          onClose={() => setPalette(false)}
        />
      )}
    </div>
  )
}
