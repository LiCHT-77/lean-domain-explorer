import { describe, expect, it } from 'vitest'
import { many, parseArgs, splitCommand, type ArgSpec } from '../cli/args'
import { LdxError } from '../cli/errors'
import { colourEnabled, resolveFormat } from '../cli/io'

const globals: ReadonlyArray<ArgSpec> = [
  { name: '--output', short: '-o', type: 'string', description: '' },
  { name: '--quiet', short: '-q', type: 'boolean', description: '' },
]

const specs: ReadonlyArray<ArgSpec> = [
  ...globals,
  { name: '--depth', type: 'integer', description: '' },
  { name: '--kind', type: 'string[]', description: '' },
  { name: '--watch', type: 'boolean', default: true, description: '' },
  { name: '--report', type: 'path', description: '' },
]

const parse = (argv: ReadonlyArray<string>) => parseArgs('demo', argv, specs, [])

function hintOf(run: () => unknown): string | null {
  try {
    run()
  } catch (cause) {
    return cause instanceof LdxError ? cause.hint : null
  }
  throw new Error('it did not fail')
}

describe('splitCommand', () => {
  const split = (argv: ReadonlyArray<string>) => splitCommand(argv, ['stats', 'check'], globals)

  it('finds the command whichever side the global flags are on', () => {
    expect(split(['stats', '-o', 'json'])).toEqual({ command: 'stats', rest: ['-o', 'json'] })
    expect(split(['-o', 'json', 'stats'])).toEqual({ command: 'stats', rest: ['-o', 'json'] })
    expect(split(['--output=json', 'check', '-q'])).toEqual({
      command: 'check',
      rest: ['--output=json', '-q'],
    })
  })

  it('does not mistake a flag value for the command', () => {
    expect(split(['-o', 'stats'])).toEqual({ command: null, rest: ['-o', 'stats'] })
  })

  it('leaves a word it does not know as an argument', () => {
    expect(split(['show', 'Fixture.Order'])).toEqual({
      command: null,
      rest: ['show', 'Fixture.Order'],
    })
  })

  it('stops reading flags after --', () => {
    expect(split(['stats', '--', '-o', 'json'])).toEqual({ command: 'stats', rest: ['-o', 'json'] })
  })
})

describe('parseArgs', () => {
  it('reads a value from the next word or after an equals sign', () => {
    expect(parse(['--depth', '3']).flags.get('--depth')).toBe(3)
    expect(parse(['--depth=3']).flags.get('--depth')).toBe(3)
    expect(parse(['-o', 'json']).flags.get('--output')).toBe('json')
  })

  it('turns a boolean on by naming it and off with --no-', () => {
    expect(parse([]).flags.get('--watch')).toBe(true)
    expect(parse(['--no-watch']).flags.get('--watch')).toBe(false)
    expect(parse(['-q']).flags.get('--quiet')).toBe(true)
    expect(parse([]).flags.has('--quiet')).toBe(false)
  })

  it('collects a repeated or comma separated list', () => {
    expect(many(parse(['--kind', 'structure', '--kind', 'theorem']), '--kind')).toEqual([
      'structure',
      'theorem',
    ])
    expect(many(parse(['--kind', 'structure,theorem']), '--kind')).toEqual(['structure', 'theorem'])
  })

  it('refuses what it cannot make sense of', () => {
    expect(() => parse(['--nope'])).toThrow('unknown option "--nope"')
    expect(hintOf(() => parse(['--dept', '2']))).toBe('Did you mean --depth?')
    expect(() => parse(['--depth'])).toThrow('--depth needs a value')
    expect(() => parse(['--depth', 'deep'])).toThrow('needs a whole number, got "deep"')
    expect(() => parse(['--watch=loud'])).toThrow('takes no value')
    expect(() => parse(['--no-depth'])).toThrow('unknown option "--no-depth"')
  })

  it('counts the arguments a command said it needs', () => {
    const slots = [
      { name: 'from', required: true, description: '' },
      { name: 'to', required: false, description: '' },
    ]
    expect(parseArgs('demo', ['a'], specs, slots).positional).toEqual(['a'])
    expect(parseArgs('demo', ['a', 'b'], specs, slots).positional).toEqual(['a', 'b'])
    expect(() => parseArgs('demo', [], specs, slots)).toThrow('expected <from>')
    expect(() => parseArgs('demo', ['a', 'b', 'c'], specs, slots)).toThrow('unexpected argument "c"')
    expect(
      parseArgs('demo', ['a', 'b', 'c'], specs, [
        { name: 'any', required: false, variadic: true, description: '' },
      ]).positional,
    ).toEqual(['a', 'b', 'c'])
  })
})

describe('resolveFormat', () => {
  it('falls back to what the command writes by default', () => {
    expect(resolveFormat(undefined, 'text', ['text', 'json'])).toBe('text')
    expect(resolveFormat('auto', 'markdown', ['markdown'])).toBe('markdown')
  })

  it('honours an explicit choice the command can write', () => {
    expect(resolveFormat('json', 'text', ['text', 'json'])).toBe('json')
  })

  it('refuses a format nobody has, and one this command has not', () => {
    expect(() => resolveFormat('yaml', 'text', ['text'])).toThrow(LdxError)
    expect(() => resolveFormat('yaml', 'text', ['text'])).toThrow('unknown output format "yaml"')
    expect(() => resolveFormat('dot', 'text', ['text', 'json'])).toThrow('cannot write dot')
    expect(hintOf(() => resolveFormat('dot', 'text', ['text', 'json']))).toBe('It writes text, json.')
  })
})

describe('colourEnabled', () => {
  it('follows the terminal unless an environment variable overrules it', () => {
    expect(colourEnabled({ isTTY: true }, {})).toBe(true)
    expect(colourEnabled({ isTTY: false }, {})).toBe(false)
    expect(colourEnabled({ isTTY: true }, { NO_COLOR: '1' })).toBe(false)
    expect(colourEnabled({ isTTY: false }, { FORCE_COLOR: '1' })).toBe(true)
    expect(colourEnabled({ isTTY: true }, { FORCE_COLOR: '0' })).toBe(true)
    expect(colourEnabled({ isTTY: true }, { NO_COLOR: '' })).toBe(true)
  })
})
