import {
  DECL_KINDS,
  EDGE_KINDS,
  type DeclKind,
  type DeclNode,
  type DomainGraph,
  type EdgeKind,
} from './types'

export type Direction = 'downstream' | 'upstream' | 'both'

export interface ViewOptions {
  /** The declaration the view is explored from; the whole project when null. */
  focus: string | null
  /** Hops from the focus; `Infinity` for the whole reachable set. */
  depth: number
  direction: Direction
  kinds: ReadonlySet<DeclKind>
  edgeKinds: ReadonlySet<EdgeKind>
  namespaces: ReadonlySet<string>
  showInternal: boolean
  showExternal: boolean
}

/** One drawn edge, carrying every dependency kind found between the two declarations. */
export interface ViewEdge {
  source: string
  target: string
  kinds: ReadonlyArray<EdgeKind>
}

export interface View {
  nodes: ReadonlyArray<DeclNode>
  edges: ReadonlyArray<ViewEdge>
}

export interface Collapsed {
  pairs: Map<string, Set<EdgeKind>>
  out: Map<string, Set<string>>
  into: Map<string, Set<string>>
}

const SEPARATOR = '\u0000'

/** The question a reader opens the graph with. */
export type LensName = 'domain' | 'structure' | 'behaviour' | 'rules' | 'everything'

/** What answers one question: the declarations worth drawing and the dependencies between them. */
export interface Lens {
  label: string
  question: string
  kinds: ReadonlySet<DeclKind>
  edgeKinds: ReadonlySet<EdgeKind>
  showInternal: boolean
}

/** Declarations that name something the domain is made of. */
const ENTITIES: ReadonlyArray<DeclKind> = ['structure', 'inductive', 'type']
/** Declarations that say what the domain does. */
const BEHAVIOUR: ReadonlyArray<DeclKind> = ['definition', 'abbreviation', 'opaque', 'predicate']

export const LENSES: Record<LensName, Lens> = {
  domain: {
    label: 'Domain',
    question: 'What the domain is made of, without the proof bodies.',
    kinds: new Set(DECL_KINDS),
    edgeKinds: new Set(EDGE_KINDS.filter((kind) => kind !== 'proof_dependency')),
    showInternal: false,
  },
  structure: {
    label: 'Structure',
    question: 'How the entities relate: which type is built out of which.',
    kinds: new Set(ENTITIES),
    edgeKinds: new Set<EdgeKind>(['type_dependency', 'field_type', 'constructor_dependency']),
    showInternal: false,
  },
  behaviour: {
    label: 'Behaviour',
    question: 'What operates on what: which definition calls which.',
    kinds: new Set(BEHAVIOUR),
    edgeKinds: new Set<EdgeKind>(['type_dependency', 'value_dependency']),
    showInternal: false,
  },
  rules: {
    label: 'Rules',
    question: 'What the domain guarantees, and about which declarations.',
    kinds: new Set(DECL_KINDS),
    edgeKinds: new Set<EdgeKind>(['statement_dependency']),
    showInternal: false,
  },
  everything: {
    label: 'Everything',
    question: 'Every dependency Lean records, including proofs and generated declarations.',
    kinds: new Set(DECL_KINDS),
    edgeKinds: new Set(EDGE_KINDS),
    showInternal: true,
  },
}

export const LENS_NAMES = Object.keys(LENSES) as ReadonlyArray<LensName>

/** The part of a view a lens decides; the focus, depth and namespaces stay as they were. */
export type LensFilters = Pick<ViewOptions, 'kinds' | 'edgeKinds' | 'showInternal'>

export function lensFilters(name: LensName): LensFilters {
  const lens = LENSES[name]
  return {
    kinds: new Set(lens.kinds),
    edgeKinds: new Set(lens.edgeKinds),
    showInternal: lens.showInternal,
  }
}

function same<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  return a.size === b.size && [...b].every((value) => a.has(value))
}

/** The lens these filters answer, or null once the reader has edited them by hand. */
export function lensOf(options: ViewOptions): LensName | null {
  return (
    LENS_NAMES.find(
      (name) =>
        LENSES[name].showInternal === options.showInternal &&
        same(options.kinds, LENSES[name].kinds) &&
        same(options.edgeKinds, LENSES[name].edgeKinds),
    ) ?? null
  )
}

export function openingOptions(graph: DomainGraph): ViewOptions {
  return {
    ...lensFilters('domain'),
    focus: null,
    depth: 2,
    direction: 'downstream',
    namespaces: new Set(graph.nodes.map((node) => node.namespace)),
    showExternal: false,
  }
}

export function isVisible(node: DeclNode, options: ViewOptions): boolean {
  if (node.isInternal && !options.showInternal) return false
  if (node.isExternal && !options.showExternal) return false
  return options.kinds.has(node.kind) && options.namespaces.has(node.namespace)
}

export function indexNodes(graph: DomainGraph): Map<string, DeclNode> {
  return new Map(graph.nodes.map((node) => [node.id, node]))
}

/** The nearest declaration that is shown: a hidden one stands for its parent. */
export function resolveVisible(
  index: ReadonlyMap<string, DeclNode>,
  id: string,
  options: ViewOptions,
): string | null {
  let current = index.get(id)
  while (current !== undefined) {
    if (isVisible(current, options)) return current.id
    current = current.parent === null ? undefined : index.get(current.parent)
  }
  return null
}

export function collapse(graph: DomainGraph, options: ViewOptions): Collapsed {
  const index = indexNodes(graph)
  const resolve = (id: string): string | null => resolveVisible(index, id, options)

  const pairs = new Map<string, Set<EdgeKind>>()
  const out = new Map<string, Set<string>>()
  const into = new Map<string, Set<string>>()
  const link = (map: Map<string, Set<string>>, from: string, to: string): void => {
    const targets = map.get(from)
    if (targets === undefined) map.set(from, new Set([to]))
    else targets.add(to)
  }

  for (const edge of graph.edges) {
    if (!options.edgeKinds.has(edge.kind)) continue
    const source = resolve(edge.source)
    const target = resolve(edge.target)
    if (source === null || target === null || source === target) continue
    const key = `${source}${SEPARATOR}${target}`
    const kinds = pairs.get(key)
    if (kinds === undefined) pairs.set(key, new Set([edge.kind]))
    else kinds.add(edge.kind)
    link(out, source, target)
    link(into, target, source)
  }
  return { pairs, out, into }
}

export function incident(
  collapsed: Collapsed,
  id: string,
): { dependencies: ReadonlyArray<ViewEdge>; dependents: ReadonlyArray<ViewEdge> } {
  const edgeFor = (source: string, target: string): ViewEdge => ({
    source,
    target,
    kinds: sortKinds(collapsed.pairs.get(`${source}${SEPARATOR}${target}`) as Set<EdgeKind>),
  })
  return {
    dependencies: [...(collapsed.out.get(id) ?? [])].sort().map((target) => edgeFor(id, target)),
    dependents: [...(collapsed.into.get(id) ?? [])].sort().map((source) => edgeFor(source, id)),
  }
}

function sortKinds(kinds: ReadonlySet<EdgeKind>): ReadonlyArray<EdgeKind> {
  return EDGE_KINDS.filter((kind) => kinds.has(kind))
}

function step(collapsed: Collapsed, id: string, direction: Direction): ReadonlyArray<string> {
  const downstream = direction === 'upstream' ? [] : [...(collapsed.out.get(id) ?? [])]
  const upstream = direction === 'downstream' ? [] : [...(collapsed.into.get(id) ?? [])]
  return [...downstream, ...upstream]
}

export function neighbourhood(
  collapsed: Collapsed,
  start: string,
  depth: number,
  direction: Direction,
): Set<string> {
  const seen = new Set([start])
  let frontier = [start]
  for (let hop = 0; hop < depth && frontier.length > 0; hop += 1) {
    const next: Array<string> = []
    for (const id of frontier) {
      for (const neighbour of step(collapsed, id, direction)) {
        if (seen.has(neighbour)) continue
        seen.add(neighbour)
        next.push(neighbour)
      }
    }
    frontier = next
  }
  return seen
}

export function buildView(graph: DomainGraph, options: ViewOptions): View {
  const index = indexNodes(graph)
  const collapsed = collapse(graph, options)
  const shown = new Set(
    graph.nodes.filter((node) => isVisible(node, options)).map((node) => node.id),
  )

  let kept = shown
  if (options.focus !== null) {
    const start = resolveVisible(index, options.focus, options)
    kept =
      start === null ? new Set<string>() : neighbourhood(collapsed, start, options.depth, options.direction)
  }

  const nodes = [...kept].sort().map((id) => index.get(id) as DeclNode)

  const edges: Array<ViewEdge> = []
  for (const key of [...collapsed.pairs.keys()].sort()) {
    const [source, target] = key.split(SEPARATOR) as [string, string]
    if (!kept.has(source) || !kept.has(target)) continue
    edges.push({ source, target, kinds: sortKinds(collapsed.pairs.get(key) as Set<EdgeKind>) })
  }

  return { nodes, edges }
}

export function searchNodes(
  graph: DomainGraph,
  query: string,
  options: ViewOptions,
): ReadonlyArray<DeclNode> {
  const needle = query.trim().toLowerCase()
  return graph.nodes
    .filter((node) => isVisible(node, options))
    .filter((node) => needle === '' || node.id.toLowerCase().includes(needle))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
}
