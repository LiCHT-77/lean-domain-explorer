import { usage } from './errors'

export type ArgType = 'string' | 'integer' | 'boolean' | 'path' | 'string[]'

export interface ArgSpec {
  name: `--${string}`
  short?: `-${string}`
  type: ArgType
  default?: string | number | boolean
  placeholder?: string
  description: string
}

export interface PositionalSpec {
  name: string
  required: boolean
  variadic?: boolean
  description: string
}

export type ArgValue = string | number | boolean | ReadonlyArray<string>

export interface Parsed {
  command: string
  flags: ReadonlyMap<string, ArgValue>
  positional: ReadonlyArray<string>
}

/**
 * Splits argv into a command path and its arguments. Global flags are accepted
 * on either side of the command, because a consumer that puts `-o json` first
 * and a person who puts it last both mean the same thing.
 */
export function splitCommand(
  argv: ReadonlyArray<string>,
  commands: ReadonlyArray<string>,
  globals: ReadonlyArray<ArgSpec>,
): { command: string | null; rest: ReadonlyArray<string> } {
  const takesValue = new Map(
    globals.flatMap((spec) => {
      const value = spec.type !== 'boolean'
      return spec.short === undefined
        ? [[spec.name, value] as const]
        : ([[spec.name, value], [spec.short, value]] as const)
    }),
  )
  const rest: Array<string> = []
  const words: Array<string> = []
  for (let at = 0; at < argv.length; at += 1) {
    const token = argv[at] as string
    if (token === '--') {
      rest.push(...argv.slice(at + 1))
      break
    }
    if (token.startsWith('-')) {
      rest.push(token)
      const name = token.split('=')[0] as `--${string}`
      if (!token.includes('=') && takesValue.get(name) === true && at + 1 < argv.length) {
        at += 1
        rest.push(argv[at] as string)
      }
      continue
    }
    if (words.length === 0 && commands.includes(token)) words.push(token)
    else rest.push(token)
  }
  return { command: words[0] ?? null, rest }
}

export function parseArgs(
  command: string,
  argv: ReadonlyArray<string>,
  specs: ReadonlyArray<ArgSpec>,
  positional: ReadonlyArray<PositionalSpec>,
): Parsed {
  const byName = new Map<string, ArgSpec>()
  for (const spec of specs) {
    byName.set(spec.name, spec)
    if (spec.short !== undefined) byName.set(spec.short, spec)
  }
  const flags = new Map<string, ArgValue>()
  const free: Array<string> = []

  for (let at = 0; at < argv.length; at += 1) {
    const token = argv[at] as string
    if (token === '--') {
      free.push(...argv.slice(at + 1))
      break
    }
    if (!token.startsWith('-') || token === '-') {
      free.push(token)
      continue
    }
    const equals = token.indexOf('=')
    const name = equals === -1 ? token : token.slice(0, equals)
    const inline = equals === -1 ? null : token.slice(equals + 1)

    if (name.startsWith('--no-')) {
      const positive = `--${name.slice(5)}`
      const spec = byName.get(positive)
      if (spec === undefined || spec.type !== 'boolean') throw unknownFlag(command, name, specs)
      flags.set(spec.name, false)
      continue
    }
    const spec = byName.get(name)
    if (spec === undefined) throw unknownFlag(command, name, specs)
    if (spec.type === 'boolean') {
      if (inline !== null && inline !== 'true' && inline !== 'false')
        throw usage(`${command}: ${spec.name} takes no value`)
      flags.set(spec.name, inline !== 'false')
      continue
    }
    const raw = inline ?? argv[at + 1]
    if (inline === null) at += 1
    if (raw === undefined) throw usage(`${command}: ${spec.name} needs a value`)
    if (spec.type === 'integer') {
      const value = Number(raw)
      if (!Number.isInteger(value))
        throw usage(`${command}: ${spec.name} needs a whole number, got "${raw}"`)
      flags.set(spec.name, value)
      continue
    }
    if (spec.type === 'string[]') {
      const previous = (flags.get(spec.name) ?? []) as ReadonlyArray<string>
      flags.set(spec.name, [...previous, ...raw.split(',').filter((part) => part !== '')])
      continue
    }
    flags.set(spec.name, raw)
  }

  for (const spec of specs)
    if (!flags.has(spec.name) && spec.default !== undefined) flags.set(spec.name, spec.default)

  const required = positional.filter((slot) => slot.required).length
  if (free.length < required)
    throw usage(
      `${command}: expected ${positional
        .filter((slot) => slot.required)
        .map((slot) => `<${slot.name}>`)
        .join(' ')}`,
    )
  const variadic = positional.some((slot) => slot.variadic === true)
  if (!variadic && free.length > positional.length)
    throw usage(`${command}: unexpected argument "${free[positional.length] as string}"`)

  return { command, flags, positional: free }
}

function unknownFlag(command: string, name: string, specs: ReadonlyArray<ArgSpec>): Error {
  const near = specs
    .map((spec) => spec.name)
    .filter((candidate) => candidate.startsWith(name.slice(0, 4)) || name.startsWith(candidate.slice(0, 4)))
  return usage(
    `${command}: unknown option "${name}"`,
    near.length > 0 ? `Did you mean ${near.join(' or ')}?` : `Run \`ldx ${command} --help\`.`,
  )
}

export function text(parsed: Parsed, name: `--${string}`): string | undefined {
  const value = parsed.flags.get(name)
  return typeof value === 'string' ? value : undefined
}

export function integer(parsed: Parsed, name: `--${string}`): number | undefined {
  const value = parsed.flags.get(name)
  return typeof value === 'number' ? value : undefined
}

export function truth(parsed: Parsed, name: `--${string}`): boolean {
  return parsed.flags.get(name) === true
}

export function many(parsed: Parsed, name: `--${string}`): ReadonlyArray<string> | undefined {
  const value = parsed.flags.get(name)
  return Array.isArray(value) ? (value as ReadonlyArray<string>) : undefined
}
