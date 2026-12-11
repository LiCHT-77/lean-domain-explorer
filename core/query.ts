import type { DeclKind, DeclNode, DomainGraph, EdgeKind } from './types'
import { DECL_KINDS, EDGE_KINDS } from './types'
import { moduleEdges, surface, type Surface } from './surface'
import { compileTarget, type Target } from './target'
import { neighbourhood, type Direction } from './view'

export interface Stats {
  project: string
  rootModule: string
  leanVersion: string
  declarations: number
  generated: number
  modules: number
  dependencies: number
  byKind: ReadonlyArray<{ kind: DeclKind; count: number }>
  byEdgeKind: ReadonlyArray<{ kind: EdgeKind; count: number }>
  mostDependedOn: ReadonlyArray<{ declaration: string; dependents: number }>
  orphans: ReadonlyArray<string>
  axioms: ReadonlyArray<string>
  byModule: ReadonlyArray<{ module: string; declarations: number; dependsOn: ReadonlyArray<string> }>
}

export function stats(graph: DomainGraph): Stats {
  const shown = surface(graph)
  const modules = moduleEdges(shown)
  return {
    project: graph.projectName,
    rootModule: graph.rootModule,
    leanVersion: graph.leanVersion,
    declarations: shown.nodes.length,
    generated: graph.nodes.length - shown.nodes.length,
    modules: shown.byModule.length,
    dependencies: shown.collapsed.pairs.size,
    byKind: DECL_KINDS.map((kind) => ({
      kind,
      count: shown.nodes.filter((node) => node.kind === kind).length,
    })).filter((entry) => entry.count > 0),
    byEdgeKind: EDGE_KINDS.map((kind) => ({
      kind,
      count: graph.edges.filter((edge) => edge.kind === kind).length,
    })).filter((entry) => entry.count > 0),
    mostDependedOn: shown.nodes
      .map((node) => ({ declaration: node.id, dependents: shown.dependents(node.id).length }))
      .filter((entry) => entry.dependents > 0)
      .sort((a, b) => b.dependents - a.dependents || (a.declaration < b.declaration ? -1 : 1))
      .slice(0, 10),
    // Not theorems: nothing referring to a proof is how proofs normally sit.
    orphans: shown.nodes
      .filter((node) => node.kind !== 'theorem' && node.kind !== 'axiom')
      .filter((node) => shown.dependents(node.id).length === 0)
      .map((node) => node.id),
    axioms: shown.nodes.filter((node) => node.kind === 'axiom').map((node) => node.id),
    byModule: shown.byModule.map(([module, nodes]) => ({
      module,
      declarations: nodes.length,
      dependsOn: [...(modules.get(module) ?? [])].sort(),
    })),
  }
}

export interface Detail {
  declaration: string
  kind: DeclKind
  module: string
  namespace: string
  signature: string
  fields: ReadonlyArray<{ name: string; type: string }>
  constructors: ReadonlyArray<{ name: string; signature: string }>
  source: { path: string; lineStart: number; lineEnd: number; text: string } | null
  dependencies: ReadonlyArray<{ declaration: string; edges: ReadonlyArray<EdgeKind> }>
  dependents: ReadonlyArray<{ declaration: string; edges: ReadonlyArray<EdgeKind> }>
}

export function show(graph: DomainGraph, id: string): Detail | null {
  const shown = surface(graph)
  const node = resolve(shown, id)
  if (node === null) return null
  return {
    declaration: node.id,
    kind: node.kind,
    module: node.module,
    namespace: node.namespace,
    signature: node.signature,
    fields: node.fields,
    constructors: node.constructors.map(({ name, signature }) => ({ name, signature })),
    source: node.source,
    dependencies: shown
      .dependencies(node.id)
      .map((target) => ({ declaration: target, edges: shown.edgeKinds(node.id, target) })),
    dependents: shown
      .dependents(node.id)
      .map((source) => ({ declaration: source, edges: shown.edgeKinds(source, node.id) })),
  }
}

/**
 * The declaration an id names, after folding Lean's generated declarations into
 * the ones they belong to: `Order.mk` answers as `Order`.
 */
export function resolve(shown: Surface, id: string): DeclNode | null {
  let current = shown.index.get(id)
  const visible = new Set(shown.nodes.map((node) => node.id))
  while (current !== undefined) {
    if (visible.has(current.id)) return current
    current = current.parent === null ? undefined : shown.index.get(current.parent)
  }
  return null
}

export function suggest(graph: DomainGraph, id: string, limit = 5): ReadonlyArray<string> {
  const needle = id.toLowerCase()
  const tail = (needle.split('.').pop() ?? needle)
  return surface(graph)
    .nodes.map((node) => node.id)
    .filter((candidate) => {
      const lower = candidate.toLowerCase()
      return lower.includes(needle) || lower.endsWith(`.${tail}`) || lower.includes(tail)
    })
    .slice(0, limit)
}

export function list(graph: DomainGraph, filter: Target): ReadonlyArray<DeclNode> {
  const target = compileTarget(filter, 'filter')
  const options = { generated: filter.generated === true, external: filter.external === true }
  const candidates = options.generated || options.external ? graph.nodes : surface(graph).nodes
  return candidates.filter((node) => target.matches(node)).sort((a, b) => (a.id < b.id ? -1 : 1))
}

export function neighbours(
  graph: DomainGraph,
  id: string,
  depth: number,
  direction: Direction,
): ReadonlyArray<string> | null {
  const shown = surface(graph)
  const node = resolve(shown, id)
  if (node === null) return null
  return [...neighbourhood(shown.collapsed, node.id, depth, direction)]
    .filter((other) => other !== node.id)
    .sort()
}

export function path(graph: DomainGraph, from: string, to: string): ReadonlyArray<string> | null {
  const shown = surface(graph)
  const start = resolve(shown, from)
  const end = resolve(shown, to)
  if (start === null || end === null) return null
  const previous = new Map<string, string>([[start.id, start.id]])
  const queue = [start.id]
  while (queue.length > 0) {
    const current = queue.shift() as string
    if (current === end.id) break
    for (const next of shown.dependencies(current)) {
      if (previous.has(next)) continue
      previous.set(next, current)
      queue.push(next)
    }
  }
  if (!previous.has(end.id)) return null
  const walk = [end.id]
  let current = end.id
  while (current !== start.id) {
    current = previous.get(current) as string
    walk.push(current)
  }
  return walk.reverse()
}
