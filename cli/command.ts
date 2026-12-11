import type { ArgSpec, Parsed, PositionalSpec } from './args'
import type { Format, Output, Streams } from './io'
import type { Config } from './project'

export interface FieldSpec {
  name: string
  type: 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array'
  nullable?: boolean
  items?: { type: FieldSpec['type'] }
  description?: string
}

export interface Context {
  readonly cwd: string
  readonly env: Record<string, string | undefined>
  readonly args: Parsed
  readonly out: Output
  readonly config: Config
  readonly streams: Streams
  readonly interactive: boolean
}

export interface CommandSpec {
  readonly name: string
  readonly summary: string
  readonly usage: string
  readonly effects: 'read_only' | 'idempotent' | 'non_idempotent'
  readonly outputKind: 'data' | 'opaque' | 'stream'
  readonly cardinality?: 'single' | 'bounded' | 'unbounded'
  readonly mediaType?: string
  readonly streamFormat?: 'ndjson'
  readonly formats: ReadonlyArray<Format>
  readonly defaultFormat: Format
  readonly args: ReadonlyArray<ArgSpec>
  readonly positional: ReadonlyArray<PositionalSpec>
  readonly fields?: ReadonlyArray<FieldSpec>
  readonly outcomes?: ReadonlyArray<number>
  readonly examples?: ReadonlyArray<string>
  readonly run: (context: Context) => number | Promise<number>
}

export const VIEW_ARGS: ReadonlyArray<ArgSpec> = [
  {
    name: '--focus',
    type: 'string',
    placeholder: 'DECL',
    description: 'Explore from this declaration instead of the whole project',
  },
  { name: '--depth', type: 'integer', placeholder: 'N', description: 'Hops from the focus (default 2)' },
  {
    name: '--direction',
    type: 'string',
    placeholder: 'WAY',
    default: 'downstream',
    description: 'downstream, upstream or both',
  },
  { name: '--kind', type: 'string[]', placeholder: 'KIND', description: 'Keep only these declaration kinds' },
  { name: '--module', type: 'string', placeholder: 'REGEX', description: 'Keep only modules matching this' },
  { name: '--generated', type: 'boolean', description: "Include the declarations Lean generated" },
  { name: '--external', type: 'boolean', description: 'Include declarations from outside the project' },
]
