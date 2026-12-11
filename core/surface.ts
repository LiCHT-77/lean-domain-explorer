import type { DeclNode, DomainGraph, EdgeKind } from './types'
import {
  collapse,
  domainViewOptions,
  indexNodes,
  isVisible,
  kindsBetween,
  type Collapsed,
} from './view'

/**
 * The domain surface: the declarations a reader of the project is meant to see,
 * and the dependencies between them with Lean's generated declarations folded
 * into the ones they were generated for. Every command reads this shape.
 */
export interface Surface {
  graph: DomainGraph
  nodes: ReadonlyArray<DeclNode>
  index: ReadonlyMap<string, DeclNode>
  collapsed: Collapsed
  byModule: ReadonlyArray<readonly [string, ReadonlyArray<DeclNode>]>
  dependencies: (id: string) => ReadonlyArray<string>
  dependents: (id: string) => ReadonlyArray<string>
  edgeKinds: (source: string, target: string) => ReadonlyArray<EdgeKind>
}

export function surface(graph: DomainGraph): Surface {
  const options = domainViewOptions(graph)
  const collapsed = collapse(graph, options)
  const nodes = graph.nodes.filter((node) => isVisible(node, options)).sort(byId)
  const byModule = new Map<string, Array<DeclNode>>()
  for (const module of graph.modules) byModule.set(module, [])
  for (const node of nodes) {
    const bucket = byModule.get(node.module)
    if (bucket === undefined) byModule.set(node.module, [node])
    else bucket.push(node)
  }
  const sorted = (ids: ReadonlySet<string> | undefined): ReadonlyArray<string> =>
    ids === undefined ? [] : [...ids].sort()

  return {
    graph,
    nodes,
    index: indexNodes(graph),
    collapsed,
    byModule: [...byModule].filter(([, bucket]) => bucket.length > 0),
    dependencies: (id) => sorted(collapsed.out.get(id)),
    dependents: (id) => sorted(collapsed.into.get(id)),
    edgeKinds: (source, target) => kindsBetween(collapsed, source, target),
  }
}

/** Dependencies between modules, as the declarations in them induce. */
export function moduleEdges(surface: Surface): ReadonlyMap<string, ReadonlySet<string>> {
  const edges = new Map<string, Set<string>>()
  for (const node of surface.nodes) {
    for (const target of surface.dependencies(node.id)) {
      const other = surface.index.get(target)
      if (other === undefined || other.module === node.module) continue
      const bucket = edges.get(node.module)
      if (bucket === undefined) edges.set(node.module, new Set([other.module]))
      else bucket.add(other.module)
    }
  }
  return edges
}

export function declarationEdges(surface: Surface): ReadonlyMap<string, ReadonlySet<string>> {
  return new Map(surface.nodes.map((node) => [node.id, new Set(surface.dependencies(node.id))]))
}

export function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}
