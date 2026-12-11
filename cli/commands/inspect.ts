import { toDot, toMermaid } from '../../core/export'
import { list, neighbours, path, show, stats } from '../../core/query'
import type { DeclKind, DomainGraph } from '../../core/types'
import { integer, many, text, truth } from '../args'
import { VIEW_ARGS, type CommandSpec, type Context } from '../command'
import { LdxError } from '../errors'
import { loadGraph, locate, staleness } from '../project'
import { declaration, viewFor } from '../viewing'

function graphOf(context: Context): DomainGraph {
  const graph = loadGraph(context.config)
  const stale = staleness(context.config, graph)
  if (stale !== null) context.out.warn(stale)
  return graph
}

/** `--fields` keeps an agent's context small; an unknown name is a usage error. */
function project<T extends Record<string, unknown>>(
  records: ReadonlyArray<T>,
  fields: ReadonlyArray<string> | undefined,
): ReadonlyArray<Record<string, unknown>> {
  if (fields === undefined || fields.length === 0) return records
  const known = Object.keys(records[0] ?? {})
  for (const field of fields)
    if (records.length > 0 && !known.includes(field))
      throw new LdxError('usage', `--fields: no field named "${field}"`, `There is ${known.join(', ')}.`)
  return records.map((record) => Object.fromEntries(fields.map((field) => [field, record[field]])))
}

export const statsCommand: CommandSpec = {
  name: 'stats',
  summary: 'Summarise the shape of the domain',
  usage: 'ldx stats',
  effects: 'read_only',
  outputKind: 'data',
  cardinality: 'single',
  formats: ['text', 'json'],
  defaultFormat: 'text',
  args: [],
  positional: [],
  fields: [
    { name: 'project', type: 'string' },
    { name: 'declarations', type: 'integer' },
    { name: 'modules', type: 'integer' },
    { name: 'dependencies', type: 'integer' },
    { name: 'byKind', type: 'array', items: { type: 'object' } },
    { name: 'byModule', type: 'array', items: { type: 'object' } },
    { name: 'mostDependedOn', type: 'array', items: { type: 'object' } },
    { name: 'orphans', type: 'array', items: { type: 'string' } },
    { name: 'axioms', type: 'array', items: { type: 'string' } },
  ],
  run(context) {
    const summary = stats(graphOf(context))
    const { bold, dim } = context.out.colour
    context.out.emit({
      json: () => summary,
      text: () =>
        [
          bold(summary.project) +
            dim(`  Lean ${summary.leanVersion}  ${summary.declarations} declarations, ${summary.generated} generated`),
          '',
          bold('Kinds'),
          ...summary.byKind.map((entry) => `  ${String(entry.count).padStart(5)}  ${entry.kind}`),
          '',
          bold('Modules'),
          ...summary.byModule.map(
            (entry) =>
              `  ${String(entry.declarations).padStart(5)}  ${entry.module}${entry.dependsOn.length === 0 ? '' : dim(`  → ${entry.dependsOn.join(', ')}`)}`,
          ),
          '',
          bold('Most depended on'),
          ...summary.mostDependedOn.map(
            (entry) => `  ${String(entry.dependents).padStart(5)}  ${entry.declaration}`,
          ),
          '',
          bold('Nothing refers to'),
          ...(summary.orphans.length === 0
            ? [dim('  (none)')]
            : summary.orphans.map((id) => `         ${id}`)),
          ...(summary.axioms.length === 0
            ? []
            : ['', bold('Axioms'), ...summary.axioms.map((id) => `         ${id}`)]),
        ].join('\n'),
    })
    return 0
  },
}

export const listCommand: CommandSpec = {
  name: 'list',
  summary: 'List the declarations in the domain',
  usage: 'ldx list [--kind structure] [--module REGEX] [--id REGEX]',
  effects: 'read_only',
  outputKind: 'data',
  cardinality: 'unbounded',
  formats: ['text', 'json', 'ndjson'],
  defaultFormat: 'text',
  args: [
    { name: '--kind', type: 'string[]', placeholder: 'KIND', description: 'Keep only these declaration kinds' },
    { name: '--module', type: 'string', placeholder: 'REGEX', description: 'Keep only matching modules' },
    { name: '--id', type: 'string', placeholder: 'REGEX', description: 'Keep only matching declaration names' },
    { name: '--generated', type: 'boolean', description: 'Include the declarations Lean generated' },
    { name: '--external', type: 'boolean', description: 'Include declarations from outside the project' },
    { name: '--limit', type: 'integer', placeholder: 'N', description: 'Stop after N declarations' },
    { name: '--offset', type: 'integer', placeholder: 'N', description: 'Skip the first N declarations' },
    { name: '--fields', type: 'string[]', placeholder: 'NAME', description: 'Keep only these fields of each record' },
  ],
  positional: [],
  fields: [
    { name: 'id', type: 'string' },
    { name: 'kind', type: 'string' },
    { name: 'module', type: 'string' },
    { name: 'signature', type: 'string' },
  ],
  examples: ['ldx list --kind structure', 'ldx list -o json --module "^Fixture\\\\.Order$"'],
  run(context) {
    const graph = graphOf(context)
    const kinds = context.args.flags.get('--kind') as ReadonlyArray<string> | undefined
    const everything = list(graph, {
      ...(kinds === undefined ? {} : { kind: kinds as ReadonlyArray<DeclKind> }),
      ...(text(context.args, '--module') === undefined ? {} : { module: text(context.args, '--module') as string }),
      ...(text(context.args, '--id') === undefined ? {} : { id: text(context.args, '--id') as string }),
      generated: truth(context.args, '--generated'),
      external: truth(context.args, '--external'),
    })
    const offset = integer(context.args, '--offset') ?? 0
    const limit = integer(context.args, '--limit')
    const page = everything.slice(offset, limit === undefined ? undefined : offset + limit)
    const kindWidth = Math.max(0, ...page.map((node) => node.kind.length))
    const idWidth = Math.max(0, ...page.map((node) => node.id.length))
    const items = project(
      page.map((node) => ({
        id: node.id,
        kind: node.kind,
        module: node.module,
        signature: node.signature,
      })),
      many(context.args, '--fields'),
    )

    context.out.emit({
      json: () => ({
        items,
        total: everything.length,
        truncated: page.length < everything.length,
        ...(limit === undefined ? {} : { next_offset: offset + page.length }),
      }),
      ndjson: () => items,
      text: () =>
        page.length === 0
          ? 'No declaration matches.'
          : [
              ...page.map(
                (node) =>
                  `${context.out.colour.dim(node.kind.padEnd(kindWidth))}  ${node.id.padEnd(idWidth)}  ${context.out.colour.dim(node.module)}`,
              ),
              context.out.colour.dim(
                `${page.length} of ${everything.length} declarations`,
              ),
            ].join('\n'),
    })
    return 0
  },
}

export const showCommand: CommandSpec = {
  name: 'show',
  summary: 'Show one declaration: its signature, its source and its dependencies',
  usage: 'ldx show <declaration>',
  effects: 'read_only',
  outputKind: 'data',
  cardinality: 'single',
  formats: ['text', 'json', 'markdown'],
  defaultFormat: 'text',
  args: [
    { name: '--source', type: 'boolean', default: true, description: 'Include the Lean source (--no-source to omit)' },
  ],
  positional: [{ name: 'declaration', required: true, description: 'The declaration to show' }],
  fields: [
    { name: 'declaration', type: 'string' },
    { name: 'kind', type: 'string' },
    { name: 'module', type: 'string' },
    { name: 'signature', type: 'string' },
    { name: 'fields', type: 'array', items: { type: 'object' } },
    { name: 'constructors', type: 'array', items: { type: 'object' } },
    { name: 'source', type: 'object', nullable: true },
    { name: 'dependencies', type: 'array', items: { type: 'object' } },
    { name: 'dependents', type: 'array', items: { type: 'object' } },
  ],
  examples: ['ldx show Fixture.Order', 'ldx show Fixture.Order -o json'],
  run(context) {
    const graph = graphOf(context)
    const id = declaration(graph, context.args.positional[0] as string)
    const detail = show(graph, id)
    if (detail === null) throw new LdxError('not_found', `no declaration named "${id}"`)
    const withSource = truth(context.args, '--source')
    const { bold, dim, cyan } = context.out.colour

    context.out.emit({
      json: () => (withSource ? detail : { ...detail, source: null }),
      markdown: () =>
        [
          `### \`${detail.declaration}\``,
          '',
          '```lean',
          `${detail.kind} ${detail.signature}`,
          ...detail.fields.map((field) => `  ${field.name} : ${field.type}`),
          '```',
          '',
          `In \`${detail.module}\`${detail.source === null ? '' : ` at \`${detail.source.path}:${detail.source.lineStart}\``}.`,
          '',
          ...(detail.dependencies.length === 0
            ? []
            : ['Uses:', '', ...detail.dependencies.map((edge) => `- \`${edge.declaration}\` (${edge.edges.join(', ')})`), '']),
          ...(detail.dependents.length === 0
            ? []
            : ['Used by:', '', ...detail.dependents.map((edge) => `- \`${edge.declaration}\` (${edge.edges.join(', ')})`), '']),
        ].join('\n'),
      text: () =>
        [
          `${dim(detail.kind)} ${bold(detail.declaration)}`,
          dim(
            `in ${detail.module}${detail.source === null ? '' : ` · ${locate(context.config, context.cwd, detail.source.path)}:${detail.source.lineStart}`}`,
          ),
          '',
          `  ${detail.signature}`,
          ...(detail.fields.length === 0
            ? []
            : ['', bold('  Fields'), ...detail.fields.map((field) => `    ${field.name} : ${dim(field.type)}`)]),
          ...(detail.constructors.length <= 1
            ? []
            : ['', bold('  Constructors'), ...detail.constructors.map((one) => `    ${one.signature}`)]),
          ...(detail.source === null || !withSource
            ? []
            : ['', bold('  Source'), ...detail.source.text.split('\n').map((line) => `    ${line}`)]),
          '',
          bold(`  Uses (${detail.dependencies.length})`),
          ...detail.dependencies.map((edge) => `    ${cyan(edge.declaration)} ${dim(edge.edges.join(' · '))}`),
          '',
          bold(`  Used by (${detail.dependents.length})`),
          ...detail.dependents.map((edge) => `    ${cyan(edge.declaration)} ${dim(edge.edges.join(' · '))}`),
        ].join('\n'),
    })
    return 0
  },
}

export const depsCommand: CommandSpec = {
  name: 'deps',
  summary: 'List everything a declaration reaches, or everything that reaches it',
  usage: 'ldx deps <declaration> [--direction upstream] [--depth N]',
  effects: 'read_only',
  outputKind: 'data',
  cardinality: 'unbounded',
  formats: ['text', 'json', 'ndjson'],
  defaultFormat: 'text',
  args: [
    {
      name: '--direction',
      type: 'string',
      default: 'downstream',
      placeholder: 'WAY',
      description: 'downstream (what it uses), upstream (what uses it) or both',
    },
    { name: '--depth', type: 'integer', placeholder: 'N', description: 'Hops to follow (default: all)' },
    { name: '--limit', type: 'integer', placeholder: 'N', description: 'Stop after N declarations' },
    { name: '--offset', type: 'integer', placeholder: 'N', description: 'Skip the first N declarations' },
    { name: '--fields', type: 'string[]', placeholder: 'NAME', description: 'Keep only these fields of each record' },
  ],
  positional: [{ name: 'declaration', required: true, description: 'Where to start' }],
  fields: [
    { name: 'id', type: 'string' },
    { name: 'kind', type: 'string' },
    { name: 'module', type: 'string' },
  ],
  examples: ['ldx deps Fixture.Order', 'ldx deps Fixture.Quantity --direction upstream'],
  run(context) {
    const graph = graphOf(context)
    const id = declaration(graph, context.args.positional[0] as string)
    const direction = text(context.args, '--direction') ?? 'downstream'
    if (direction !== 'downstream' && direction !== 'upstream' && direction !== 'both')
      throw new LdxError('usage', '--direction must be downstream, upstream or both')
    const reached = neighbours(graph, id, integer(context.args, '--depth') ?? Infinity, direction) ?? []
    const index = new Map(graph.nodes.map((node) => [node.id, node]))
    const offset = integer(context.args, '--offset') ?? 0
    const limit = integer(context.args, '--limit')
    const page: ReadonlyArray<string> = reached.slice(
      offset,
      limit === undefined ? undefined : offset + limit,
    )
    const items = project(
      page.map((other) => ({
        id: other,
        kind: index.get(other)?.kind ?? 'definition',
        module: index.get(other)?.module ?? '',
      })),
      many(context.args, '--fields'),
    )

    context.out.emit({
      json: () => ({
        declaration: id,
        direction,
        items,
        total: reached.length,
        truncated: page.length < reached.length,
      }),
      ndjson: () => items,
      text: () =>
        page.length === 0
          ? `${id} reaches nothing ${direction}.`
          : page
              .map(
                (other) =>
                  `${context.out.colour.dim((index.get(other)?.kind ?? '').padEnd(13))} ${other}`,
              )
              .join('\n'),
    })
    return 0
  },
}

export const pathCommand: CommandSpec = {
  name: 'path',
  summary: 'Show the shortest dependency path between two declarations',
  usage: 'ldx path <from> <to>',
  effects: 'read_only',
  outputKind: 'data',
  cardinality: 'single',
  formats: ['text', 'json'],
  defaultFormat: 'text',
  args: [],
  positional: [
    { name: 'from', required: true, description: 'The declaration to start from' },
    { name: 'to', required: true, description: 'The declaration to reach' },
  ],
  fields: [
    { name: 'from', type: 'string' },
    { name: 'to', type: 'string' },
    { name: 'path', type: 'array', nullable: true, items: { type: 'string' } },
  ],
  examples: ['ldx path Fixture.Order Fixture.Quantity'],
  run(context) {
    const graph = graphOf(context)
    const from = declaration(graph, context.args.positional[0] as string)
    const to = declaration(graph, context.args.positional[1] as string)
    const walk = path(graph, from, to)
    context.out.emit({
      json: () => ({ from, to, path: walk }),
      text: () =>
        walk === null ? `${from} does not depend on ${to}.` : walk.join('\n  → '),
    })
    return 0
  },
}

export const exportCommand: CommandSpec = {
  name: 'export',
  summary: 'Write the graph as a Mermaid or Graphviz diagram to embed in a document',
  usage: 'ldx export [--focus DECL] [-o mermaid|dot|json]',
  effects: 'read_only',
  outputKind: 'opaque',
  mediaType: 'text/plain',
  formats: ['mermaid', 'dot', 'json', 'markdown'],
  defaultFormat: 'mermaid',
  args: [
    ...VIEW_ARGS,
    { name: '--flat', type: 'boolean', description: 'Do not draw a box per module' },
    { name: '--edge-labels', type: 'boolean', description: 'Label each edge with its dependency kinds' },
  ],
  positional: [],
  examples: [
    'ldx export --focus Fixture.Order --depth 1 > order.mmd',
    'ldx export -o dot | dot -Tsvg > domain.svg',
  ],
  run(context) {
    const view = viewFor(context, graphOf(context))
    const options = {
      grouped: !truth(context.args, '--flat'),
      labels: truth(context.args, '--edge-labels'),
    }
    context.out.emit({
      mermaid: () => toMermaid(view, options),
      dot: () => toDot(view, options),
      markdown: () => ['```mermaid', toMermaid(view, options).trimEnd(), '```'].join('\n'),
      json: () => ({
        nodes: view.nodes.map((node) => ({
          id: node.id,
          kind: node.kind,
          module: node.module,
          signature: node.signature,
        })),
        edges: view.edges,
      }),
    })
    return 0
  },
}
