import { createInterface } from 'node:readline'
import { renderReport } from '../core/report'
import { evaluate } from '../core/rules'
import { toMermaid } from '../core/export'
import { list, neighbours, path, show, stats, suggest } from '../core/query'
import { surface } from '../core/surface'
import type { DeclKind, DomainGraph } from '../core/types'
import { buildView, domainViewOptions } from '../core/view'
import type { CommandSpec } from './command'
import { LdxError } from './errors'
import { loadGraph, type Config } from './project'

interface Tool {
  name: string
  description: string
  schema: unknown
  call: (graph: DomainGraph, config: Config, input: Record<string, unknown>) => unknown
}

const DECLARATION = { type: 'string', description: 'A fully qualified Lean declaration, e.g. Fixture.Order' }

const TOOLS: ReadonlyArray<Tool> = [
  {
    name: 'domain_stats',
    description:
      'Summarise the Lean domain model: how many declarations of each kind, which modules depend on which, what is most depended on, what nothing refers to, and which axioms exist.',
    schema: { type: 'object', properties: {} },
    call: (graph) => stats(graph),
  },
  {
    name: 'domain_list',
    description:
      'List the declarations in the domain model, optionally narrowed by kind, by module or by a regular expression on the name.',
    schema: {
      type: 'object',
      properties: {
        kind: { type: 'array', items: { type: 'string' }, description: 'structure, inductive, definition, predicate, theorem, axiom, …' },
        module: { type: 'string', description: 'Regular expression on the module name' },
        id: { type: 'string', description: 'Regular expression on the declaration name' },
        limit: { type: 'integer', description: 'Stop after this many (default 200)' },
      },
    },
    call: (graph, _config, input) => {
      const found = list(graph, {
        ...(Array.isArray(input['kind']) ? { kind: input['kind'] as ReadonlyArray<DeclKind> } : {}),
        ...(typeof input['module'] === 'string' ? { module: input['module'] } : {}),
        ...(typeof input['id'] === 'string' ? { id: input['id'] } : {}),
      })
      const limit = typeof input['limit'] === 'number' ? input['limit'] : 200
      return {
        total: found.length,
        truncated: found.length > limit,
        items: found
          .slice(0, limit)
          .map((node) => ({ id: node.id, kind: node.kind, module: node.module, signature: node.signature })),
      }
    },
  },
  {
    name: 'domain_show',
    description:
      'Everything known about one declaration: its kind, its signature, the fields or constructors of a type, the Lean source, what it depends on and what depends on it.',
    schema: { type: 'object', properties: { declaration: DECLARATION }, required: ['declaration'] },
    call: (graph, _config, input) => {
      const id = string(input, 'declaration')
      const detail = show(graph, id)
      if (detail === null) throw missing(graph, id)
      return detail
    },
  },
  {
    name: 'domain_dependencies',
    description:
      'Which declarations a declaration reaches, or which reach it. Use direction "upstream" to find everything that would be affected by changing it.',
    schema: {
      type: 'object',
      properties: {
        declaration: DECLARATION,
        direction: { type: 'string', enum: ['downstream', 'upstream', 'both'] },
        depth: { type: 'integer', description: 'Hops to follow; omit for all of them' },
      },
      required: ['declaration'],
    },
    call: (graph, _config, input) => {
      const direction = input['direction']
      const reached = neighbours(
        graph,
        string(input, 'declaration'),
        typeof input['depth'] === 'number' ? input['depth'] : Infinity,
        direction === 'upstream' || direction === 'both' ? direction : 'downstream',
      )
      if (reached === null) throw missing(graph, string(input, 'declaration'))
      return { declaration: input['declaration'], total: reached.length, items: reached }
    },
  },
  {
    name: 'domain_path',
    description:
      'The shortest dependency path from one declaration to another, or null when the first does not depend on the second.',
    schema: {
      type: 'object',
      properties: { from: DECLARATION, to: DECLARATION },
      required: ['from', 'to'],
    },
    call: (graph, _config, input) => ({
      path: path(graph, string(input, 'from'), string(input, 'to')),
    }),
  },
  {
    name: 'domain_check',
    description:
      'Run the project rules in ldx.config.json against the domain model and return every violation, with the Lean file and line it is at.',
    schema: { type: 'object', properties: {} },
    call: (graph, config) => {
      const findings = evaluate(graph, config.rules)
      return { rules: config.rules.length, ok: findings.length === 0, findings }
    },
  },
  {
    name: 'domain_report',
    description:
      'The whole domain surface as Markdown: every declaration grouped by module with its signature, its shape and its dependencies. Read this to learn the model before changing it.',
    schema: { type: 'object', properties: {} },
    call: (graph) => ({ report: renderReport(graph) }),
  },
  {
    name: 'domain_diagram',
    description:
      'A Mermaid flowchart of the domain, optionally only the neighbourhood of one declaration. Paste it into Markdown.',
    schema: {
      type: 'object',
      properties: {
        focus: DECLARATION,
        depth: { type: 'integer', description: 'Hops around the focus (default 2)' },
      },
    },
    call: (graph, _config, input) => {
      const base = domainViewOptions(graph)
      const focus = typeof input['focus'] === 'string' ? input['focus'] : null
      const resolved = focus === null ? null : (surface(graph).index.get(focus)?.id ?? focus)
      const view = buildView(graph, {
        ...base,
        focus: resolved,
        depth: typeof input['depth'] === 'number' ? input['depth'] : base.depth,
      })
      return { mermaid: toMermaid(view, { grouped: true, labels: false }), declarations: view.nodes.length }
    },
  },
]

function missing(graph: DomainGraph, id: string): LdxError {
  const near = suggest(graph, id)
  return new LdxError(
    'not_found',
    `no declaration named "${id}"`,
    near.length === 0 ? 'Call domain_list to see what there is.' : `Did you mean ${near.join(', ')}?`,
  )
}

function string(input: Record<string, unknown>, name: string): string {
  const value = input[name]
  if (typeof value !== 'string') throw new LdxError('usage', `${name} must be a string`)
  return value
}

export const mcp: CommandSpec = {
  name: 'mcp',
  summary: 'Serve the domain model to a coding agent over MCP on stdio',
  usage: 'ldx mcp',
  effects: 'read_only',
  outputKind: 'stream',
  streamFormat: 'ndjson',
  formats: ['ndjson', 'text'],
  defaultFormat: 'ndjson',
  args: [],
  positional: [],
  examples: ['ldx mcp'],
  async run(context) {
    const { config, streams } = context
    const reply = (message: unknown) => streams.out(`${JSON.stringify(message)}\n`)

    await new Promise<void>((settle) => {
      const lines = createInterface({ input: process.stdin })
      lines.on('close', settle)
      lines.on('line', (line) => {
        if (line.trim() === '') return
        let request: { id?: unknown; method?: unknown; params?: unknown }
        try {
          request = JSON.parse(line) as typeof request
        } catch {
          reply({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'invalid JSON' } })
          return
        }
        const id = request.id ?? null
        try {
          const result = handle(config, request.method, (request.params ?? {}) as Record<string, unknown>)
          if (result !== undefined) reply({ jsonrpc: '2.0', id, result })
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : String(cause)
          reply({
            jsonrpc: '2.0',
            id,
            error: { code: request.method === 'tools/call' ? -32603 : -32601, message },
          })
        }
      })
    })
    return 0
  },
}

export function handle(
  config: Config,
  method: unknown,
  params: Record<string, unknown>,
): unknown | undefined {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: '2025-06-18',
        serverInfo: { name: 'lean-domain-explorer', version: '0.1.0' },
        capabilities: { tools: {} },
        instructions:
          'The Lean domain model of this project, extracted from the compiled environment. ' +
          'Call domain_report or domain_stats first to learn the shape, then domain_show and ' +
          'domain_dependencies for one declaration. domain_check reports the project rules it breaks.',
      }
    case 'notifications/initialized':
      return undefined
    case 'ping':
      return {}
    case 'tools/list':
      return {
        tools: TOOLS.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.schema,
        })),
      }
    case 'tools/call': {
      const name = params['name']
      const tool = TOOLS.find((candidate) => candidate.name === name)
      if (tool === undefined) throw new LdxError('not_found', `no tool named "${String(name)}"`)
      // A tool that fails answers in the result, which is what an agent reads.
      try {
        const body = tool.call(loadGraph(config), config, (params['arguments'] ?? {}) as Record<string, unknown>)
        return { content: [{ type: 'text', text: JSON.stringify(body, null, 1) }] }
      } catch (cause) {
        const hint = cause instanceof LdxError && cause.hint !== null ? `\n${cause.hint}` : ''
        return {
          isError: true,
          content: [{ type: 'text', text: `${cause instanceof Error ? cause.message : String(cause)}${hint}` }],
        }
      }
    }
    default:
      throw new LdxError('usage', `unsupported method "${String(method)}"`)
  }
}

export const MCP_TOOL_NAMES: ReadonlyArray<string> = TOOLS.map((tool) => tool.name)
