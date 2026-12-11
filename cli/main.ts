import { parseArgs, splitCommand, text, truth, type ArgSpec } from './args'
import type { CommandSpec, Context } from './command'
import { build, dev, extract, init } from './commands/run'
import {
  depsCommand,
  exportCommand,
  listCommand,
  pathCommand,
  showCommand,
  statsCommand,
} from './commands/inspect'
import { schemaCommand } from './commands/schema'
import { check, diff, report } from './commands/surface'
import { LdxError, usage } from './errors'
import { mcp } from './mcp'
import { colourEnabled, Output, reportError, resolveFormat, type Streams } from './io'
import { loadConfig } from './project'

declare const __LDX_VERSION__: string | undefined
export const VERSION = typeof __LDX_VERSION__ === 'string' ? __LDX_VERSION__ : '0.0.0-dev'

export const GLOBAL_ARGS: ReadonlyArray<ArgSpec> = [
  {
    name: '--output',
    short: '-o',
    type: 'string',
    default: 'auto',
    placeholder: 'FORMAT',
    description: 'auto, text, json, ndjson, markdown, mermaid, dot or github',
  },
  { name: '--graph', type: 'path', placeholder: 'FILE', description: 'Read this extracted graph' },
  { name: '--config', short: '-c', type: 'path', placeholder: 'FILE', description: 'Read this configuration' },
  { name: '--color', type: 'boolean', description: 'Colour the text output (--no-color to disable)' },
  { name: '--quiet', short: '-q', type: 'boolean', description: 'Keep progress and advice off stderr' },
  { name: '--help', short: '-h', type: 'boolean', description: 'Show what this command does' },
  { name: '--version', short: '-V', type: 'boolean', description: 'Print the version' },
]

export const COMMANDS: ReadonlyArray<CommandSpec> = [
  dev,
  extract,
  report,
  check,
  diff,
  statsCommand,
  listCommand,
  showCommand,
  depsCommand,
  pathCommand,
  exportCommand,
  build,
  init,
  mcp,
  schemaCommand(VERSION, () => COMMANDS, GLOBAL_ARGS),
]

/** Running `ldx` with nothing to do should do the thing people came for. */
const DEFAULT_COMMAND = 'dev'

export async function main(
  argv: ReadonlyArray<string>,
  streams: Streams,
  env: Record<string, string | undefined>,
  cwd: string,
  interactive: boolean,
): Promise<number> {
  let output: Output | null = null
  try {
    const names = COMMANDS.map((command) => command.name)
    const { command: name, rest } = splitCommand(argv, names, GLOBAL_ARGS)

    if (name === null) {
      const bare = parseArgs('ldx', rest, GLOBAL_ARGS, [
        { name: 'argument', required: false, variadic: true, description: '' },
      ])
      if (truth(bare, '--version')) {
        streams.out(`${VERSION}\n`)
        return 0
      }
      if (truth(bare, '--help')) {
        streams.out(rootHelp())
        return 0
      }
      if (bare.positional.length > 0)
        throw usage(
          `unknown command "${bare.positional[0] as string}"`,
          `Run \`ldx --help\` for the ${names.length} commands there are.`,
        )
    }

    const command = COMMANDS.find((candidate) => candidate.name === (name ?? DEFAULT_COMMAND))
    if (command === undefined) throw usage(`unknown command "${String(name)}"`)
    const args = parseArgs(command.name, rest, [...GLOBAL_ARGS, ...command.args], command.positional)
    if (truth(args, '--help')) {
      streams.out(commandHelp(command))
      return 0
    }
    if (truth(args, '--version')) {
      streams.out(`${VERSION}\n`)
      return 0
    }

    const colours = args.flags.has('--color')
      ? truth(args, '--color')
      : colourEnabled({ isTTY: interactive }, env)
    const format = resolveFormat(text(args, '--output'), command.defaultFormat, command.formats)
    output = new Output(
      format,
      truth(args, '--quiet') ? { out: streams.out, err: () => {} } : streams,
      colours,
    )

    const context: Context = {
      cwd,
      env,
      args,
      out: output,
      streams,
      interactive,
      config: loadConfig(cwd, {
        config: text(args, '--config'),
        graph: text(args, '--graph'),
        report: text(args, '--report'),
        project: text(args, '--project'),
        rootModule: text(args, '--root'),
        extractor: text(args, '--extractor'),
      }),
    }
    return await command.run(context)
  } catch (cause) {
    return reportError(cause, output, streams)
  }
}

function rootHelp(): string {
  const width = Math.max(...COMMANDS.map((command) => command.name.length))
  return [
    'ldx — extract, review and explore the domain model of a Lean 4 project.',
    '',
    'Usage: ldx [command] [options]',
    `       ldx            same as \`ldx ${DEFAULT_COMMAND}\``,
    '',
    'Commands',
    ...COMMANDS.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`),
    '',
    'Options',
    ...GLOBAL_ARGS.map((spec) => `  ${flagLabel(spec).padEnd(width + 12)}  ${spec.description}`),
    '',
    'Getting started',
    '  ldx init --ci github   write ldx.config.json and a workflow that enforces it',
    '  ldx extract            build the graph from the Lean sources',
    '  ldx report --write     write the report to commit and review',
    '  ldx dev                explore it in a browser',
    '',
    '`ldx schema` prints the machine-readable description of every command.',
    '',
  ].join('\n')
}

function commandHelp(command: CommandSpec): string {
  const specs = [...command.args, ...GLOBAL_ARGS]
  const width = Math.max(...specs.map((spec) => flagLabel(spec).length))
  return [
    `ldx ${command.name} — ${command.summary}`,
    '',
    `Usage: ${command.usage}`,
    ...(command.positional.length === 0
      ? []
      : [
          '',
          'Arguments',
          ...command.positional.map(
            (slot) => `  ${`<${slot.name}>`.padEnd(width)}  ${slot.description}`,
          ),
        ]),
    '',
    'Options',
    ...command.args.map((spec) => `  ${flagLabel(spec).padEnd(width)}  ${spec.description}`),
    ...GLOBAL_ARGS.map((spec) => `  ${flagLabel(spec).padEnd(width)}  ${spec.description}`),
    '',
    `Writes ${command.formats.join(', ')} (default ${command.defaultFormat}).`,
    ...(command.outcomes === undefined ? [] : ['Exits 1 when it finds something; that is not an error.']),
    ...(command.examples === undefined ? [] : ['', 'Examples', ...command.examples.map((line) => `  ${line}`)]),
    '',
  ].join('\n')
}

function flagLabel(spec: ArgSpec): string {
  const name = spec.short === undefined ? spec.name : `${spec.short}, ${spec.name}`
  return spec.type === 'boolean' ? name : `${name} ${spec.placeholder ?? 'VALUE'}`
}

export { LdxError }
