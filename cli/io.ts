import { LdxError, RETRYABLE } from './errors'

export const FORMATS = ['auto', 'text', 'json', 'ndjson', 'markdown', 'mermaid', 'dot', 'github'] as const
export type FormatName = (typeof FORMATS)[number]
export type Format = Exclude<FormatName, 'auto'>

export interface Renderers {
  text?: () => string
  json?: () => unknown
  ndjson?: () => Iterable<unknown>
  markdown?: () => string
  mermaid?: () => string
  dot?: () => string
  github?: () => string
}

export interface Paint {
  bold: (text: string) => string
  dim: (text: string) => string
  red: (text: string) => string
  yellow: (text: string) => string
  green: (text: string) => string
  cyan: (text: string) => string
}

const CODES = { bold: '1', dim: '2', red: '31', yellow: '33', green: '32', cyan: '36' } as const

export function paint(enabled: boolean): Paint {
  const wrap = (code: string) => (text: string) => (enabled ? `\u001b[${code}m${text}\u001b[0m` : text)
  return {
    bold: wrap(CODES.bold),
    dim: wrap(CODES.dim),
    red: wrap(CODES.red),
    yellow: wrap(CODES.yellow),
    green: wrap(CODES.green),
    cyan: wrap(CODES.cyan),
  }
}

export function colourEnabled(stream: { isTTY?: boolean }, env: Record<string, string | undefined>): boolean {
  if (env['NO_COLOR'] !== undefined && env['NO_COLOR'] !== '') return false
  if (env['FORCE_COLOR'] !== undefined && env['FORCE_COLOR'] !== '0') return true
  return stream.isTTY === true
}

export interface Streams {
  out: (chunk: string) => void
  err: (chunk: string) => void
}

/**
 * Data goes to stdout in the format the caller chose; everything else goes to
 * stderr. A command declares the formats it can render and gets a usage error
 * for any other, rather than silently falling back to something else.
 */
export class Output {
  readonly colour: Paint

  constructor(
    readonly format: Format,
    private readonly streams: Streams,
    colours: boolean,
  ) {
    this.colour = paint(colours)
  }

  emit(renderers: Renderers): void {
    const render = renderers[this.format]
    if (render === undefined) {
      const available = (Object.keys(renderers) as ReadonlyArray<Format>).join(', ')
      throw new LdxError('usage', `this command cannot write ${this.format}`, `It writes ${available}.`)
    }
    if (this.format === 'json') {
      this.streams.out(`${JSON.stringify((render as () => unknown)(), null, 2)}\n`)
      return
    }
    if (this.format === 'ndjson') {
      for (const record of (render as () => Iterable<unknown>)())
        this.streams.out(`${JSON.stringify(record)}\n`)
      return
    }
    const body = (render as () => string)()
    this.streams.out(body.endsWith('\n') || body === '' ? body : `${body}\n`)
  }

  /** Progress and advice. Never stdout: a consumer may be piping it into jq. */
  note(message: string): void {
    this.streams.err(`${message}\n`)
  }

  warn(message: string): void {
    this.streams.err(`${this.colour.yellow('warning')} ${message}\n`)
  }

  get structured(): boolean {
    return this.format === 'json' || this.format === 'ndjson'
  }
}

export function resolveFormat(
  requested: string | undefined,
  fallback: Format,
  allowed: ReadonlyArray<Format>,
): Format {
  if (requested === undefined || requested === 'auto') return fallback
  if (!FORMATS.includes(requested as FormatName))
    throw new LdxError('usage', `unknown output format "${requested}"`, `Expected one of ${FORMATS.join(', ')}.`)
  if (!allowed.includes(requested as Format))
    throw new LdxError(
      'usage',
      `this command cannot write ${requested}`,
      `It writes ${allowed.join(', ')}.`,
    )
  return requested as Format
}

export function reportError(error: unknown, output: Output | null, streams: Streams): number {
  const known =
    error instanceof LdxError
      ? error
      : new LdxError('io', error instanceof Error ? error.message : String(error))
  if (output !== null && output.structured) {
    streams.err(
      `${JSON.stringify({
        error: {
          kind: known.kind,
          message: known.message,
          ...(known.hint === null ? {} : { hint: known.hint }),
          exit_code: known.exitCode,
          retryable: RETRYABLE[known.kind],
        },
      })}\n`,
    )
    return known.exitCode
  }
  const colour = paint(output !== null && process.stderr.isTTY === true)
  streams.err(`${colour.red('error')} ${known.message}\n`)
  if (known.hint !== null) streams.err(`${colour.dim(known.hint)}\n`)
  return known.exitCode
}
