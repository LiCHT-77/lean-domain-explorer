/**
 * Exit codes are the part of the contract that needs no parsing, so every
 * failure picks one from this table and `ldx schema` publishes it.
 */
export const EXIT_CODES = {
  usage: 2,
  graph_missing: 3,
  not_found: 4,
  toolchain_missing: 5,
  extract_failed: 6,
  config_invalid: 7,
  io: 8,
  graph_unsupported: 9,
} as const

export type ErrorKind = keyof typeof EXIT_CODES

export const ERROR_DESCRIPTIONS: Record<ErrorKind, string> = {
  usage: 'The arguments do not name a command this tool has.',
  graph_missing: 'No extracted graph was found.',
  not_found: 'The declaration or file asked for does not exist.',
  toolchain_missing: 'Lean or Lake is not on PATH.',
  extract_failed: 'The extractor ran and failed.',
  config_invalid: 'ldx.config.json does not describe a valid configuration.',
  io: 'Reading or writing a file failed.',
  graph_unsupported: 'The graph was written by an incompatible version of the extractor.',
}

export const RETRYABLE: Record<ErrorKind, boolean> = {
  usage: false,
  graph_missing: false,
  not_found: false,
  toolchain_missing: false,
  extract_failed: false,
  config_invalid: false,
  io: true,
  graph_unsupported: false,
}

/** Exit 1 means the command found what it looks for, which is not a failure. */
export const FINDINGS_EXIT = 1

export class LdxError extends Error {
  constructor(
    readonly kind: ErrorKind,
    message: string,
    readonly hint: string | null = null,
  ) {
    super(message)
    this.name = 'LdxError'
  }

  get exitCode(): number {
    return EXIT_CODES[this.kind]
  }
}

export function usage(message: string, hint: string | null = null): LdxError {
  return new LdxError('usage', message, hint)
}
