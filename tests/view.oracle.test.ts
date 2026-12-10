/**
 * This oracle owns what the viewer draws for a set of filters: which
 * declarations `isVisible` shows, the declarations and edges `buildView`
 * returns, the declaration a hidden one stands for, which `resolveVisible`
 * decides, and the direct dependencies `incident` lists for the detail pane.
 * It owns `viewer/src/view.ts#isVisible`, `#buildView`, `#resolveVisible` and
 * `#incident`.
 *
 * buildView(graph, { focus: null, … })        // → every declaration the filters allow
 * buildView(graph, { focus: 'A', depth: 1 })  // → A and the declarations one hop away
 * buildView(graph, { direction: 'upstream' }) // → the declarations that reach A instead
 * buildView(graph, { edgeKinds: without('proof_dependency') })
 *                                             // → no edge carrying a proof dependency
 * resolveVisible(index, 'S.mk', options)      // → 'S' when S.mk is hidden and S is shown
 *
 * The case that is easy to get wrong: Lean generates `S.mk`, `S.field` and
 * `S.rec` for one `structure S`, and a definition that uses the structure
 * refers to those, not to `S`. Hiding them would delete the dependency a
 * reader came for, so each one stands for the declaration it was generated
 * for. A dependency on `S.mk` therefore has to appear as a dependency on `S`,
 * once, even when three generated declarations carried it; and a dependency
 * that lands back on the declaration it came from has to disappear.
 *
 * Three parts decide every answer. The *filters* say which declarations are
 * shown: the declaration kind, the namespace, and whether generated and
 * external declarations are included. The *standing-for chain* carries a
 * hidden declaration to the nearest shown declaration it was generated for,
 * through `parent`, and drops it when there is none. The *neighbourhood* is
 * the set of declarations within `depth` hops of the focus, over the edges
 * that survive the filters and the chain, in the chosen direction.
 *
 * Laws. For every graph and every set of filters: the view shows exactly the
 * declarations in the neighbourhood of the focus, or every shown declaration
 * when there is no focus (spec §7.2: 上流・下流依存関係の探索, 依存関係の探索深度の指定).
 * The view draws exactly one edge per ordered pair of shown declarations that
 * some allowed dependency connects after standing-for, carrying exactly the
 * kinds of those dependencies (spec §7.2: エッジ種別による絞り込み, §7.3: 証明本体の
 * 依存関係は非表示). And a declaration stands for the nearest shown declaration
 * on its `parent` chain (spec §6.6: 構造体のフィールドやコンストラクタは…原則として親
 * ノードに集約する).
 *
 * The edges are where this is easy to get wrong: a pair whose only
 * dependencies were filtered out must not be drawn, a pair connected by three
 * dependencies must be drawn once, and a self-reference created by
 * standing-for must not be drawn at all.
 *
 * Two further laws come from the panes around the graph. `isVisible` is true
 * for a declaration exactly when the kind, the namespace and the two
 * show-them switches all allow it (spec §6.6). And `incident` lists, for any
 * declaration, the declarations it depends on and the declarations that refer
 * to it, with the kinds between them, whatever the focus and the depth are
 * (spec §7.4: 直接依存する宣言, この宣言を参照する宣言).
 *
 * All four answer for every graph: a call that fails instead of answering
 * breaks its law, so the driver records a failure as the observation.
 *
 * How the oracle knows. The model recomputes all three from the graph: the
 * chain by walking `parent` with a step bound, and the neighbourhood by
 * relaxing hop distances over the whole edge list until they stop changing,
 * where production walks a frontier. The histories vary the shape of the
 * graph, which declarations are hidden, the parent chains, the filters, the
 * focus, the depth and the direction, and name the eight situations the laws
 * turn on. The driver calls the real functions and records the drawn view and
 * the resolution of every declaration; the check compares each law's part of
 * it.
 *
 * Limits. Parent chains form a forest, which is what the extractor produces,
 * since a parent is always a declaration whose source range encloses its
 * child's; `tests/extract.test.ts` checks that on the generated graph, and no
 * law here decides a cyclic chain. The oracle judges what is drawn, not how it
 * is laid out: dagre placement and the React Flow rendering are outside it.
 * `searchNodes` and `domainViewOptions` are left to the ordinary tests.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass, type Observation, type Verdict } from '@tanstack/oracles'
import {
  DECL_KINDS,
  EDGE_KINDS,
  type DeclKind,
  type DeclNode,
  type DomainGraph,
  type EdgeKind,
} from '../viewer/src/types'
import {
  buildView,
  collapse,
  incident,
  indexNodes,
  isVisible,
  resolveVisible,
  type Direction,
  type ViewOptions,
} from '../viewer/src/view'

const NAMESPACES = ['N0', 'N1', 'N2', 'N3'] as const
const DIRECTIONS: ReadonlyArray<Direction> = ['downstream', 'upstream', 'both']
const SEPARATOR = '\u0000'
const UNLIMITED_DEPTH = 5

interface HistoryNode {
  id: number
  kind: number
  parent: number
  internal: boolean
  external: boolean
  ns: number
}

interface HistoryEdge {
  from: number
  to: number
  kind: number
}

interface History {
  nodes: ReadonlyArray<HistoryNode>
  edges: ReadonlyArray<HistoryEdge>
  focus: number
  depth: number
  direction: number
  showInternal: boolean
  showExternal: boolean
  kindMask: ReadonlyArray<boolean>
  edgeMask: ReadonlyArray<boolean>
  nsMask: ReadonlyArray<boolean>
}

interface Plan {
  graph: DomainGraph
  options: ViewOptions
}

const mask = (length: number) => fc.array(fc.boolean(), { minLength: length, maxLength: length })

const arbitrary: fc.Arbitrary<History> = fc.record({
  nodes: fc.array(
    fc.record({
      id: fc.integer({ min: 0, max: 40 }),
      kind: fc.integer({ min: 0, max: DECL_KINDS.length - 1 }),
      parent: fc.integer({ min: -1, max: 20 }),
      internal: fc.boolean(),
      external: fc.boolean(),
      ns: fc.integer({ min: 0, max: NAMESPACES.length - 1 }),
    }),
    { maxLength: 12 },
  ),
  edges: fc.array(
    fc.record({
      from: fc.integer({ min: 0, max: 20 }),
      to: fc.integer({ min: 0, max: 20 }),
      kind: fc.integer({ min: 0, max: EDGE_KINDS.length - 1 }),
    }),
    { maxLength: 24 },
  ),
  focus: fc.integer({ min: -1, max: 20 }),
  depth: fc.integer({ min: 0, max: UNLIMITED_DEPTH }),
  direction: fc.integer({ min: 0, max: DIRECTIONS.length - 1 }),
  showInternal: fc.boolean(),
  showExternal: fc.boolean(),
  kindMask: mask(DECL_KINDS.length),
  edgeMask: mask(EDGE_KINDS.length),
  nsMask: mask(NAMESPACES.length),
})

/** Every generated history is legal: the indices wrap and the parents point backwards. */
function resolve(history: History): Plan {
  const seen = new Set<string>()
  const raw = history.nodes.filter((node) => {
    const id = `d${node.id}`
    if (seen.has(id)) return false
    seen.add(id)
    return true
  })
  const ids = raw.map((node) => `d${node.id}`)
  const nodes: Array<DeclNode> = raw.map((node, index) => ({
    id: ids[index]!,
    name: ids[index]!,
    kind: DECL_KINDS[node.kind % DECL_KINDS.length]!,
    namespace: NAMESPACES[node.ns % NAMESPACES.length]!,
    module: 'M',
    signature: `${ids[index]!} : Unit`,
    isInternal: node.internal,
    isExternal: node.external,
    parent: node.parent < 0 || index === 0 ? null : ids[node.parent % index]!,
    source: null,
    fields: [],
    constructors: [],
  }))
  const edges =
    ids.length === 0
      ? []
      : history.edges.map((edge) => ({
          source: ids[edge.from % ids.length]!,
          target: ids[edge.to % ids.length]!,
          kind: EDGE_KINDS[edge.kind % EDGE_KINDS.length]!,
        }))
  const graph: DomainGraph = {
    schemaVersion: 1,
    leanVersion: '4.35.0',
    projectName: 'generated',
    rootModule: 'M',
    modules: ['M'],
    sourceDigest: '0',
    sourceFiles: [],
    nodes,
    edges,
  }
  const options: ViewOptions = {
    mode: history.edgeMask[EDGE_KINDS.indexOf('proof_dependency')] === true ? 'dependency' : 'domain',
    focus: history.focus < 0 || ids.length === 0 ? null : ids[history.focus % ids.length]!,
    depth: history.depth >= UNLIMITED_DEPTH ? Infinity : history.depth,
    direction: DIRECTIONS[history.direction % DIRECTIONS.length]!,
    kinds: new Set(DECL_KINDS.filter((_, index) => history.kindMask[index] === true)),
    edgeKinds: new Set(EDGE_KINDS.filter((_, index) => history.edgeMask[index] === true)),
    namespaces: new Set(NAMESPACES.filter((_, index) => history.nsMask[index] === true)),
    showInternal: history.showInternal,
    showExternal: history.showExternal,
  }
  return { graph, options }
}

interface IncidentEntry {
  id: string
  dependencies: Array<{ source: string; target: string; kinds: Array<EdgeKind> }>
  dependents: Array<{ source: string; target: string; kinds: Array<EdgeKind> }>
}

interface Expected {
  nodes: Array<string>
  edges: Array<{ source: string; target: string; kinds: Array<EdgeKind> }>
  resolution: Array<[string, string | null]>
  visibility: Array<[string, boolean]>
  incident: Array<IncidentEntry>
  shown: Array<string>
  collapsed: boolean
  dropped: boolean
  filteredKind: boolean
}

/** The whole answer, recomputed from the graph without production's help. */
function model(plan: Plan): Expected {
  const { graph, options } = plan
  const byId = new Map(graph.nodes.map((node) => [node.id, node]))
  const shows = (node: DeclNode): boolean =>
    (options.showInternal || !node.isInternal) &&
    (options.showExternal || !node.isExternal) &&
    options.kinds.has(node.kind as DeclKind) &&
    options.namespaces.has(node.namespace)

  const stands = new Map<string, string | null>()
  for (const node of graph.nodes) {
    let hop: DeclNode | undefined = node
    let answer: string | null = null
    for (let steps = 0; steps <= graph.nodes.length && hop !== undefined; steps += 1) {
      if (shows(hop)) {
        answer = hop.id
        break
      }
      hop = hop.parent === null ? undefined : byId.get(hop.parent)
    }
    stands.set(node.id, answer)
  }

  const pairs = new Map<string, Set<EdgeKind>>()
  let collapsed = false
  let dropped = false
  let filteredKind = false
  for (const edge of graph.edges) {
    if (!options.edgeKinds.has(edge.kind)) {
      filteredKind = true
      continue
    }
    const source = stands.get(edge.source) ?? null
    const target = stands.get(edge.target) ?? null
    if (source === null || target === null) {
      dropped = true
      continue
    }
    if (source !== edge.source || target !== edge.target) collapsed = true
    if (source === target) continue
    const key = `${source}${SEPARATOR}${target}`
    const kinds = pairs.get(key)
    if (kinds === undefined) pairs.set(key, new Set([edge.kind]))
    else kinds.add(edge.kind)
  }

  const kindsOf = (source: string, target: string): Array<EdgeKind> => {
    const found = pairs.get(`${source}${SEPARATOR}${target}`) ?? new Set<EdgeKind>()
    return EDGE_KINDS.filter((kind) => found.has(kind))
  }
  const connected = [...pairs.keys()].map((key) => key.split(SEPARATOR) as [string, string])

  const shown = graph.nodes.filter(shows).map((node) => node.id)
  let kept: Set<string>
  if (options.focus === null) {
    kept = new Set(shown)
  } else {
    const start = stands.get(options.focus) ?? null
    kept = new Set<string>()
    if (start !== null) {
      const distance = new Map([[start, 0]])
      for (let changed = true; changed; ) {
        changed = false
        for (const [a, b] of connected) {
          const steps: Array<[string, string]> =
            options.direction === 'downstream'
              ? [[a, b]]
              : options.direction === 'upstream'
                ? [[b, a]]
                : [
                    [a, b],
                    [b, a],
                  ]
          for (const [from, to] of steps) {
            const reached = distance.get(from)
            if (reached === undefined || reached + 1 > options.depth) continue
            const known = distance.get(to)
            if (known === undefined || known > reached + 1) {
              distance.set(to, reached + 1)
              changed = true
            }
          }
        }
      }
      kept = new Set(distance.keys())
    }
  }

  const byKey = (a: { source: string; target: string }, b: { source: string; target: string }) =>
    `${a.source}${SEPARATOR}${a.target}` < `${b.source}${SEPARATOR}${b.target}` ? -1 : 1

  return {
    nodes: [...kept].sort(),
    edges: connected
      .filter(([source, target]) => kept.has(source) && kept.has(target))
      .map(([source, target]) => ({ source, target, kinds: kindsOf(source, target) }))
      .sort(byKey),
    resolution: graph.nodes.map((node) => [node.id, stands.get(node.id) ?? null]),
    visibility: graph.nodes.map((node) => [node.id, shows(node)]),
    incident: graph.nodes.map((node) => ({
      id: node.id,
      dependencies: connected
        .filter(([source]) => source === node.id)
        .map(([, target]) => target)
        .sort()
        .map((target) => ({ source: node.id, target, kinds: kindsOf(node.id, target) })),
      dependents: connected
        .filter(([, target]) => target === node.id)
        .map(([source]) => source)
        .sort()
        .map((source) => ({ source, target: node.id, kinds: kindsOf(source, node.id) })),
    })),
    shown,
    collapsed,
    dropped,
    filteredKind,
  }
}

/** A call that fails instead of answering is recorded as its observation. */
function record(
  observe: (checkpoint: string, value: unknown) => void,
  checkpoint: string,
  compute: () => unknown,
): void {
  try {
    observe(checkpoint, compute())
  } catch (error) {
    observe(checkpoint, { failed: String(error) })
  }
}

function driver(plan: Plan, observe: (checkpoint: string, value: unknown) => void): void {
  record(observe, 'view', () => {
    const view = buildView(plan.graph, plan.options)
    return {
      nodes: view.nodes.map((node) => node.id),
      edges: view.edges.map((edge) => ({
        source: edge.source,
        target: edge.target,
        kinds: [...edge.kinds],
      })),
    }
  })
  record(observe, 'resolution', () => {
    const index = indexNodes(plan.graph)
    return plan.graph.nodes.map((node) => [node.id, resolveVisible(index, node.id, plan.options)])
  })
  record(observe, 'visibility', () =>
    plan.graph.nodes.map((node) => [node.id, isVisible(node, plan.options)]),
  )
  record(observe, 'incident', () => {
    const collapsed = collapse(plan.graph, plan.options)
    return plan.graph.nodes.map((node) => {
      const links = incident(collapsed, node.id)
      return {
        id: node.id,
        dependencies: links.dependencies.map((edge) => ({ ...edge, kinds: [...edge.kinds] })),
        dependents: links.dependents.map((edge) => ({ ...edge, kinds: [...edge.kinds] })),
      }
    })
  })
}

function observed(observations: ReadonlyArray<Observation>, checkpoint: string): unknown {
  const found = observations.find((observation) => observation.checkpoint === checkpoint)
  if (found === undefined) throw new Error(`the driver recorded no ${checkpoint}`)
  return found.value
}

function states(plan: Plan, expected: Expected): Array<string> {
  const reached: Array<string> = []
  if (plan.options.focus === null) reached.push('whole project')
  else if (expected.nodes.length > 0) reached.push('focused')
  if (expected.collapsed) reached.push('standing for a parent')
  if (expected.dropped) reached.push('dependency dropped')
  if (expected.filteredKind) reached.push('dependency kind filtered')
  if (plan.options.focus !== null && expected.nodes.length < expected.shown.length)
    reached.push('depth limited')
  if (plan.options.depth === Infinity && plan.options.focus !== null) reached.push('unlimited depth')
  if (expected.nodes.length === 0) reached.push('nothing shown')
  return reached
}

const DECLARED_STATES = [
  'whole project',
  'focused',
  'standing for a parent',
  'dependency dropped',
  'dependency kind filtered',
  'depth limited',
  'unlimited depth',
  'nothing shown',
] as const

const allKinds = DECL_KINDS.map(() => true)
const allEdges = EDGE_KINDS.map(() => true)
const domainEdges = EDGE_KINDS.map((kind) => kind !== 'proof_dependency')
const allNamespaces = NAMESPACES.map(() => true)

/** A chain of three: a generated declaration under a generated one under a shown one. */
const chain: History = {
  nodes: [
    { id: 1, kind: 0, parent: -1, internal: false, external: false, ns: 0 },
    { id: 2, kind: 7, parent: 0, internal: true, external: false, ns: 0 },
    { id: 3, kind: 8, parent: 1, internal: true, external: false, ns: 0 },
    { id: 4, kind: 2, parent: -1, internal: false, external: false, ns: 0 },
  ],
  edges: [{ from: 3, to: 2, kind: 0 }],
  focus: -1,
  depth: 2,
  direction: 0,
  showInternal: false,
  showExternal: false,
  kindMask: allKinds,
  edgeMask: domainEdges,
  nsMask: allNamespaces,
}

/** Three declarations the filters all show, none of them generated. */
const flat: ReadonlyArray<HistoryNode> = [
  { id: 1, kind: 0, parent: -1, internal: false, external: false, ns: 0 },
  { id: 2, kind: 2, parent: -1, internal: false, external: false, ns: 0 },
  { id: 3, kind: 5, parent: -1, internal: false, external: false, ns: 0 },
]

const constructed = [
  {
    name: 'whole project',
    enters: ['whole project'],
    build: (): History => ({ ...chain, focus: -1 }),
  },
  {
    name: 'focused on a shown declaration',
    enters: ['focused', 'depth limited'],
    build: (): History => ({ ...chain, focus: 0, depth: 1 }),
  },
  {
    name: 'a dependency on a generated declaration',
    enters: ['standing for a parent'],
    build: (): History => chain,
  },
  {
    name: 'a dependency on a generated declaration with no shown parent',
    enters: ['dependency dropped'],
    build: (): History => ({
      ...chain,
      nodes: [
        { id: 1, kind: 0, parent: -1, internal: true, external: false, ns: 0 },
        { id: 2, kind: 2, parent: -1, internal: false, external: false, ns: 0 },
      ],
      edges: [{ from: 1, to: 0, kind: 0 }],
    }),
  },
  {
    name: 'a proof dependency while the domain view is on',
    enters: ['dependency kind filtered'],
    build: (): History => ({
      ...chain,
      nodes: [
        { id: 1, kind: 5, parent: -1, internal: false, external: false, ns: 0 },
        { id: 2, kind: 2, parent: -1, internal: false, external: false, ns: 0 },
      ],
      edges: [
        { from: 0, to: 1, kind: EDGE_KINDS.indexOf('proof_dependency') },
        { from: 0, to: 1, kind: EDGE_KINDS.indexOf('statement_dependency') },
      ],
      edgeMask: domainEdges,
    }),
  },
  {
    name: 'three dependency kinds between one pair',
    enters: ['focused'],
    build: (): History => ({
      ...chain,
      nodes: [
        { id: 1, kind: 0, parent: -1, internal: false, external: false, ns: 0 },
        { id: 2, kind: 2, parent: -1, internal: false, external: false, ns: 0 },
      ],
      edges: [
        { from: 1, to: 0, kind: EDGE_KINDS.indexOf('type_dependency') },
        { from: 1, to: 0, kind: EDGE_KINDS.indexOf('value_dependency') },
        { from: 1, to: 0, kind: EDGE_KINDS.indexOf('field_type') },
      ],
      focus: 1,
      depth: 1,
      edgeMask: allEdges,
    }),
  },
  {
    name: 'two dependencies from one declaration',
    enters: ['focused'],
    build: (): History => ({
      ...chain,
      nodes: [...flat],
      edges: [
        { from: 0, to: 1, kind: 0 },
        { from: 0, to: 2, kind: 0 },
      ],
      focus: 0,
      depth: 1,
    }),
  },
  {
    name: 'a dependency two hops away',
    enters: ['focused'],
    build: (): History => ({
      ...chain,
      nodes: [...flat],
      edges: [
        { from: 0, to: 1, kind: 0 },
        { from: 1, to: 2, kind: 0 },
      ],
      focus: 0,
      depth: 2,
    }),
  },
  {
    name: 'dependencies found out of name order',
    enters: ['whole project'],
    build: (): History => ({
      ...chain,
      nodes: [...flat],
      edges: [
        { from: 1, to: 2, kind: 0 },
        { from: 0, to: 1, kind: 0 },
      ],
      focus: -1,
    }),
  },
  {
    name: 'the whole reachable set',
    enters: ['focused', 'unlimited depth'],
    build: (): History => ({ ...chain, focus: 3, depth: UNLIMITED_DEPTH, direction: 2 }),
  },
  {
    name: 'every kind filtered out',
    enters: ['nothing shown', 'whole project'],
    build: (): History => ({ ...chain, focus: -1, kindMask: DECL_KINDS.map(() => false) }),
  },
] as const

const histories = {
  arbitrary,
  states: [...DECLARED_STATES],
  runs: 200,
  fixedSeeds: [20261208],
  constructed: [...constructed],
}

const shared = {
  histories,
  resolve,
  model,
  reached: (plan: Plan, _trace: ReadonlyArray<Observation>, expected: Expected) =>
    states(plan, expected),
  driver,
}

type ViewObservation = {
  nodes: Array<string>
  edges: Array<{ source: string; target: string; kinds: Array<EdgeKind> }>
}

/** Replace one observation of the trace with a wrong answer. */
function corrupt(
  checkpoint: string,
  wrong: (value: unknown) => unknown,
): (trace: ReadonlyArray<Observation>) => ReadonlyArray<Observation> {
  return (trace) =>
    trace.map((observation) =>
      observation.checkpoint === checkpoint
        ? { checkpoint, value: wrong(observation.value) }
        : observation,
    )
}

oracleProperty<History, Expected, Plan>({
  ...shared,
  id: 'view/shown-declarations',
  law: {
    statement:
      'For every graph and every set of filters, buildView returns exactly the declarations within `depth` hops of the focus in the chosen direction, over the dependencies that survive the filters and the standing-for chain, and exactly the declarations the filters allow when there is no focus; it answers for every graph rather than failing.',
    authority:
      'Lean Domain Explorer 実装指示書 §7.2 (上流・下流依存関係の探索, 依存関係の探索深度の指定, 名前空間による絞り込み, 宣言種別による絞り込み) and §6.6 (デフォルトでは内部宣言と外部ライブラリを非表示にする).',
    limits:
      'Says nothing about the drawn edges beyond the declarations they connect, nor about the layout.',
  },
  owns: ['viewer/src/view.ts#buildView'],
  check: (_plan, observations, expected): Verdict =>
    differs(
      'view.nodes',
      'shown declarations',
      (observed(observations, 'view') as ViewObservation).nodes,
      expected.nodes,
    ) ?? pass,
  calibrations: [
    {
      name: 'a generated declaration slips into the view',
      law: 'shown declarations',
      history: { constructed: 'a dependency on a generated declaration' },
      corrupt: corrupt('view', (value) => ({
        ...(value as ViewObservation),
        nodes: [...(value as ViewObservation).nodes, 'd2'].sort(),
      })),
    },
    {
      name: 'the focus itself is left out',
      law: 'shown declarations',
      history: { constructed: 'focused on a shown declaration' },
      corrupt: corrupt('view', (value) => ({
        ...(value as ViewObservation),
        nodes: (value as ViewObservation).nodes.slice(1),
      })),
    },
  ],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  id: 'view/drawn-dependencies',
  law: {
    statement:
      'For every graph and every set of filters, buildView draws exactly one edge per ordered pair of shown declarations that at least one allowed dependency connects after the standing-for chain is applied, carrying exactly the kinds of those dependencies in a fixed order, and draws no edge for a pair with none, for a pair outside the view, or from a declaration to itself; it answers for every graph rather than failing.',
    authority:
      'Lean Domain Explorer 実装指示書 §7.2 (エッジ種別による絞り込み, 選択ノードに関連するエッジの強調), §7.3 (Domain View は証明本体の依存関係を非表示とする), §6.6 (構造体のフィールドやコンストラクタは親ノードに集約する).',
    limits: 'Says nothing about which declarations are shown, nor about how an edge is drawn.',
  },
  owns: ['viewer/src/view.ts#buildView'],
  check: (_plan, observations, expected): Verdict =>
    differs(
      'view.edges',
      'drawn dependencies',
      (observed(observations, 'view') as ViewObservation).edges,
      expected.edges,
    ) ?? pass,
  calibrations: [
    {
      name: 'a drawn edge goes missing',
      law: 'drawn dependencies',
      history: { constructed: 'three dependency kinds between one pair' },
      corrupt: corrupt('view', (value) => ({
        ...(value as ViewObservation),
        edges: (value as ViewObservation).edges.slice(1),
      })),
    },
    {
      name: 'a filtered proof dependency is drawn anyway',
      law: 'drawn dependencies',
      history: { constructed: 'a proof dependency while the domain view is on' },
      corrupt: corrupt('view', (value) => ({
        ...(value as ViewObservation),
        edges: (value as ViewObservation).edges.map((edge) => ({
          ...edge,
          kinds: [...edge.kinds, 'proof_dependency' as EdgeKind],
        })),
      })),
    },
  ],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  id: 'view/standing-for',
  law: {
    statement:
      'For every graph and every set of filters, resolveVisible maps a declaration to itself when the filters show it, otherwise to the nearest declaration on its `parent` chain that the filters show, and to nothing when the chain reaches none; it answers for every graph rather than failing.',
    authority:
      'Lean Domain Explorer 実装指示書 §6.6 (構造体のフィールドやコンストラクタは独立したノードとして大量に表示するのではなく、原則として親ノードに集約する).',
    limits:
      'The parent chains form a forest, which is what the extractor produces; a cyclic chain is not generated and no law decides it.',
  },
  owns: ['viewer/src/view.ts#resolveVisible'],
  check: (_plan, observations, expected): Verdict =>
    differs(
      'resolution',
      'standing for a parent',
      observed(observations, 'resolution'),
      expected.resolution.map((entry) => [...entry]),
    ) ?? pass,
  calibrations: [
    {
      name: 'a hidden declaration stands for itself',
      law: 'standing for a parent',
      history: { constructed: 'a dependency on a generated declaration' },
      corrupt: corrupt('resolution', (value) =>
        (value as Array<[string, string | null]>).map(([id]) => [id, id]),
      ),
    },
  ],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  id: 'view/filters',
  law: {
    statement:
      'For every declaration and every set of filters, isVisible is true exactly when the filters list its kind and its namespace, and either the declaration is not generated or generated ones are shown, and either it is not external or external ones are shown; otherwise it is false.',
    authority:
      'Lean Domain Explorer 実装指示書 §6.6 (デフォルトでは非表示にし、必要に応じて表示できるようにする) and §7.2 (名前空間による絞り込み, 宣言種別による絞り込み).',
    limits: 'Says nothing about the order the viewer lists the shown declarations in.',
  },
  owns: ['viewer/src/view.ts#isVisible'],
  check: (_plan, observations, expected): Verdict =>
    differs(
      'visibility',
      'filters',
      observed(observations, 'visibility'),
      expected.visibility.map((entry) => [...entry]),
    ) ?? pass,
  calibrations: [
    {
      name: 'a generated declaration counts as shown',
      law: 'filters',
      history: { constructed: 'a dependency on a generated declaration' },
      corrupt: corrupt('visibility', (value) =>
        (value as Array<[string, boolean]>).map(([id]) => [id, true]),
      ),
    },
  ],
})

oracleProperty<History, Expected, Plan>({
  ...shared,
  id: 'view/direct-dependencies',
  law: {
    statement:
      'For every declaration and every set of filters, incident lists in name order exactly the shown declarations that one or more allowed dependencies lead to from it, and exactly the shown declarations that lead to it, each with the kinds of the dependencies between the two, whatever the focus and the depth are.',
    authority: 'Lean Domain Explorer 実装指示書 §7.4 (直接依存する宣言, この宣言を参照する宣言).',
    limits: 'Says nothing about what the graph pane draws for the same declaration.',
  },
  owns: ['viewer/src/view.ts#incident'],
  check: (_plan, observations, expected): Verdict =>
    differs(
      'incident',
      'direct dependencies',
      observed(observations, 'incident'),
      expected.incident,
    ) ?? pass,
  calibrations: [
    {
      name: 'a referring declaration is left out',
      law: 'direct dependencies',
      history: { constructed: 'two dependencies from one declaration' },
      corrupt: corrupt('incident', (value) =>
        (value as Array<IncidentEntry>).map((entry) => ({ ...entry, dependents: [] })),
      ),
    },
    {
      name: 'a dependency is listed twice',
      law: 'direct dependencies',
      history: { constructed: 'two dependencies from one declaration' },
      corrupt: corrupt('incident', (value) =>
        (value as Array<IncidentEntry>).map((entry) => ({
          ...entry,
          dependencies: [...entry.dependencies, ...entry.dependencies],
        })),
      ),
    },
  ],
})
