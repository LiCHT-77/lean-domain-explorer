import { DECL_KINDS, EDGE_KINDS, type DeclKind, type DomainGraph } from '../core/types'
import { resolve, suggest } from '../core/query'
import { surface } from '../core/surface'
import { buildView, domainViewOptions, type Direction, type View, type ViewOptions } from '../core/view'
import { many, integer, text, truth } from './args'
import type { Context } from './command'
import { LdxError } from './errors'

const DIRECTIONS: ReadonlyArray<Direction> = ['downstream', 'upstream', 'both']

/** Resolves a declaration the way the viewer does, and says so when it cannot. */
export function declaration(graph: DomainGraph, id: string): string {
  const found = resolve(surface(graph), id)
  if (found !== null) return found.id
  const near = suggest(graph, id)
  throw new LdxError(
    'not_found',
    `no declaration named "${id}" in ${graph.projectName}`,
    near.length === 0 ? 'Run `ldx list` to see what there is.' : `Did you mean ${near.join(', ')}?`,
  )
}

export function viewOptions(context: Context, graph: DomainGraph): ViewOptions {
  const base = domainViewOptions(graph)
  const focus = text(context.args, '--focus')
  const kinds = many(context.args, '--kind')
  const direction = text(context.args, '--direction') ?? base.direction
  if (!DIRECTIONS.includes(direction as Direction))
    throw new LdxError('usage', `--direction must be one of ${DIRECTIONS.join(', ')}`)
  for (const kind of kinds ?? [])
    if (!DECL_KINDS.includes(kind as DeclKind))
      throw new LdxError('usage', `--kind: unknown declaration kind "${kind}"`, `Expected one of ${DECL_KINDS.join(', ')}.`)

  const generated = truth(context.args, '--generated')
  return {
    ...base,
    mode: generated ? 'dependency' : 'domain',
    focus: focus === undefined ? null : declaration(graph, focus),
    depth: integer(context.args, '--depth') ?? base.depth,
    direction: direction as Direction,
    kinds: kinds === undefined ? base.kinds : new Set(kinds as ReadonlyArray<DeclKind>),
    edgeKinds: generated ? new Set(EDGE_KINDS) : base.edgeKinds,
    showInternal: generated,
    showExternal: truth(context.args, '--external'),
  }
}

export function viewFor(context: Context, graph: DomainGraph): View {
  const view = buildView(graph, viewOptions(context, graph))
  const module = text(context.args, '--module')
  if (module === undefined) return view
  const pattern = new RegExp(module)
  const kept = new Set(view.nodes.filter((node) => pattern.test(node.module)).map((node) => node.id))
  return {
    nodes: view.nodes.filter((node) => kept.has(node.id)),
    edges: view.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target)),
  }
}
