import type { ArgSpec } from '../args'
import type { CommandSpec } from '../command'
import { ERROR_DESCRIPTIONS, EXIT_CODES, FINDINGS_EXIT, RETRYABLE, type ErrorKind } from '../errors'

/**
 * The agent-facing contract: https://clispec.dev/spec/v0.3/. Text stays the
 * piped default because this tool is a reporter, and the spec asks a tool that
 * keeps a text default to declare it rather than leave a consumer to find out.
 */
export function schemaDocument(
  version: string,
  commands: ReadonlyArray<CommandSpec>,
  globals: ReadonlyArray<ArgSpec>,
  only: ReadonlyArray<string>,
): unknown {
  const chosen = only.length === 0 ? commands : commands.filter((command) => only.includes(command.name))
  return {
    clispec: '0.3',
    name: 'ldx',
    version,
    description: 'Extract, review and explore the domain model of a Lean 4 project.',
    output: { tty: 'text', piped: 'text' },
    global_args: globals.map(argument),
    commands: chosen.map((command) => ({
      name: command.name,
      description: command.summary,
      effects: command.effects,
      output_kind: command.outputKind,
      ...(command.outputKind === 'data' ? { cardinality: command.cardinality ?? 'single' } : {}),
      ...(command.outputKind === 'opaque' ? { media_type: command.mediaType ?? 'text/plain' } : {}),
      ...(command.outputKind === 'stream' ? { stream_format: command.streamFormat ?? 'ndjson' } : {}),
      ...(command.cardinality === 'unbounded' && command.outputKind === 'data'
        ? {
            pagination: { style: 'offset', offset_arg: '--offset', limit_arg: '--limit' },
            fields_arg: '--fields',
          }
        : {}),
      args: [
        ...command.positional.map((slot) => ({
          name: slot.name,
          type: slot.variadic === true ? 'string[]' : 'string',
          required: slot.required,
          positional: true,
          description: slot.description,
        })),
        ...command.args.map(argument),
      ],
      ...(command.outputKind === 'data'
        ? command.fields === undefined
          ? { stdout_schema: {} }
          : { output_fields: command.fields }
        : {}),
      ...(command.examples === undefined ? {} : { examples: command.examples }),
    })),
    errors: (Object.keys(EXIT_CODES) as ReadonlyArray<ErrorKind>).map((kind) => ({
      kind,
      exit_code: EXIT_CODES[kind],
      retryable: RETRYABLE[kind],
      description: ERROR_DESCRIPTIONS[kind],
    })),
    outcomes: [
      {
        code: FINDINGS_EXIT,
        name: 'findings',
        description:
          'The command found what it looks for: a broken rule, a stale report, or a change. The report is on stdout. Not an error.',
      },
    ],
  }
}

function argument(spec: ArgSpec): unknown {
  return {
    name: spec.name,
    ...(spec.short === undefined ? {} : { short: spec.short }),
    type: spec.type === 'string[]' ? 'string[]' : spec.type,
    ...(spec.default === undefined ? {} : { default: spec.default }),
    description: spec.description,
  }
}

export function schemaCommand(
  version: string,
  commands: () => ReadonlyArray<CommandSpec>,
  globals: ReadonlyArray<ArgSpec>,
): CommandSpec {
  return {
    name: 'schema',
    summary: 'Print the machine-readable description of this tool',
    usage: 'ldx schema [command]',
    effects: 'read_only',
    outputKind: 'data',
    cardinality: 'single',
    formats: ['json'],
    defaultFormat: 'json',
    args: [],
    positional: [
      { name: 'command', required: false, variadic: true, description: 'Narrow the document to these commands' },
    ],
    examples: ['ldx schema', 'ldx schema check'],
    run(context) {
      context.out.emit({
        json: () => schemaDocument(version, commands(), globals, context.args.positional),
      })
      return 0
    },
  }
}
