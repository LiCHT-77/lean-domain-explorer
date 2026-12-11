import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { COMMANDS, GLOBAL_ARGS } from '../cli/main'
import { repoRoot } from './graph'

const binary = resolve(repoRoot, 'bin/ldx.mjs')

interface Run {
  code: number
  out: string
  err: string
}

function ldx(args: ReadonlyArray<string>, cwd = repoRoot, env: Record<string, string> = {}): Run {
  const result = spawnSync('node', [binary, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', ...env },
  })
  return { code: result.status ?? -1, out: result.stdout, err: result.stderr }
}

beforeAll(() => {
  // Always the current source: a stale bundle would test yesterday's CLI.
  execFileSync('node', ['scripts/build-cli.mjs'], { cwd: repoRoot, stdio: 'pipe' })
}, 60_000)

describe('the command surface', () => {
  it('names every command in its help, and takes --help without a config', () => {
    const help = ldx(['--help'], tmpdir())
    expect(help.code).toBe(0)
    for (const name of ['extract', 'report', 'check', 'diff', 'dev', 'mcp', 'schema'])
      expect(help.out).toContain(`  ${name}`)
  })

  it('prints its version', () => {
    expect(ldx(['--version']).out.trim()).toBe(
      (JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { version: string }).version,
    )
  })

  it('answers --help for a command with the flags it really takes', () => {
    const help = ldx(['check', '--help'])
    expect(help.out).toContain('--fail-on SEVERITY')
    expect(help.out).toContain('Exits 1 when it finds something')
    expect(help.out).toContain('-o, --output FORMAT')
  })

  it('describes itself without a project, a config or a graph', () => {
    const schema = ldx(['schema'], tmpdir())
    expect(schema.code).toBe(0)
    const document = JSON.parse(schema.out) as { clispec: string; commands: ReadonlyArray<unknown> }
    expect(document.clispec).toBe('0.3')
    expect(document.commands.length).toBeGreaterThan(10)
  })

  it('narrows the schema to one command', () => {
    const document = JSON.parse(ldx(['schema', 'diff']).out) as {
      commands: ReadonlyArray<{ name: string }>
    }
    expect(document.commands.map((command) => command.name)).toEqual(['diff'])
  })
})

describe('usage errors', () => {
  it('exits 2 and suggests a flag that exists', () => {
    const run = ldx(['check', '--fail-onn', 'error'])
    expect(run.code).toBe(2)
    expect(run.err).toContain('unknown option "--fail-onn"')
    expect(run.err).toContain('Did you mean --fail-on')
    expect(run.out).toBe('')
  })

  it('exits 2 on an unknown command without guessing what was meant', () => {
    const run = ldx(['chekc'])
    expect(run.code).toBe(2)
    expect(run.err).toContain('unknown command "chekc"')
  })

  it('exits 2 for a missing argument and for an unknown format', () => {
    expect(ldx(['show']).code).toBe(2)
    expect(ldx(['show']).err).toContain('expected <declaration>')
    expect(ldx(['stats', '-o', 'yaml']).code).toBe(2)
    expect(ldx(['stats', '-o', 'mermaid']).err).toContain('cannot write mermaid')
    expect(ldx(['check', '--fail-on', 'loud']).code).toBe(2)
  })

  it('exits 4 and offers near misses for a declaration that is not there', () => {
    const run = ldx(['show', 'Fixture.Ordeer'])
    expect(run.code).toBe(4)
    expect(run.err).toContain('no declaration named "Fixture.Ordeer"')
  })

  it('exits 3 with the command that would fix it when there is no graph', () => {
    const run = ldx(['stats', '--graph', 'nowhere.json'])
    expect(run.code).toBe(3)
    expect(run.err).toContain('Run `ldx extract`')
  })

  it('writes the error as JSON on stderr when JSON was asked for', () => {
    const run = ldx(['stats', '--graph', 'nowhere.json', '-o', 'json'])
    expect(run.code).toBe(3)
    const envelope = JSON.parse(run.err.trim().split('\n').pop() as string) as {
      error: { kind: string; exit_code: number; retryable: boolean; hint: string }
    }
    expect(envelope.error).toMatchObject({ kind: 'graph_missing', exit_code: 3, retryable: false })
    expect(envelope.error.hint).toContain('ldx extract')
  })
})

describe('stdout carries only data', () => {
  it('keeps the stale-graph warning off stdout', () => {
    const run = ldx(['stats', '-o', 'json'])
    expect(() => JSON.parse(run.out)).not.toThrow()
  })

  it('leaves stderr empty under --quiet', () => {
    expect(ldx(['stats', '-o', 'json', '--quiet']).err).toBe('')
  })

  it('writes no escape codes when NO_COLOR is set', () => {
    expect(ldx(['stats']).out).not.toMatch(/\u001b\[/)
  })

  it('colours the output when FORCE_COLOR asks for it', () => {
    expect(ldx(['stats'], repoRoot, { NO_COLOR: '', FORCE_COLOR: '1' }).out).toMatch(/\u001b\[/)
  })
})

describe('check', () => {
  it('exits 0 with the committed report current, and says what it looked at', () => {
    const run = ldx(['check'])
    expect(run.code).toBe(0)
    expect(run.out).toContain('29 declarations, 4 rules')
    expect(run.out).toContain('fixtures/domain-surface.md is up to date')
  })

  it('exits 1 when a warning is enough to fail', () => {
    const run = ldx(['check', '--fail-on', 'warn'])
    expect(run.code).toBe(1)
    expect(run.out).toContain('0 errors, 2 warnings, 0 notes')
  })

  it('writes GitHub annotations with paths this repository can open', () => {
    const run = ldx(['check', '-o', 'github'])
    expect(run.out).toContain(
      '::warning file=fixtures/Fixture/Inventory.lean,line=38,title=no-axioms::axiom Fixture.stockLedgerIsConsistent is forbidden',
    )
  })

  it('reports findings as JSON with openable paths and a verdict', () => {
    const run = ldx(['check', '-o', 'json'])
    const body = JSON.parse(run.out) as {
      ok: boolean
      declarations: number
      findings: ReadonlyArray<{ source: { path: string } | null }>
      report: { path: string; current: boolean }
    }
    expect(body).toMatchObject({ ok: true, declarations: 29 })
    expect(body.findings[0]?.source?.path).toBe('fixtures/Fixture/Inventory.lean')
    expect(body.report).toEqual({ path: 'fixtures/domain-surface.md', exists: true, current: true })
  })

  it('keeps no report when the project says so', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-noreport-'))
    const config = join(scratch, 'ldx.config.json')
    writeFileSync(config, JSON.stringify({ graph: join(repoRoot, '.ldx/graph.json'), report: false }))
    const run = ldx(['check', '-c', config])
    expect(run.code).toBe(0)
    expect(run.out).not.toContain('report')
    const refused = ldx(['report', '--write', '-c', config])
    expect(refused.code).toBe(7)
    expect(refused.err).toContain('keeps no committed report')
  })

  it('exits 1 when the committed report is out of date', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-report-'))
    const stale = join(scratch, 'stale.md')
    writeFileSync(stale, '# not the report\n')
    const run = ldx(['check', '--report', stale])
    expect(run.code).toBe(1)
    expect(run.out).toContain('is out of date')
    expect(ldx(['check', '--report', stale, '--skip-report']).code).toBe(0)
  })
})

describe('report', () => {
  it('writes Markdown to stdout, and nothing else', () => {
    const run = ldx(['report'])
    expect(run.code).toBe(0)
    expect(run.out).toBe(readFileSync(join(repoRoot, 'fixtures/domain-surface.md'), 'utf8'))
  })

  it('exits 1 on --check with a stale file and names the first line that differs', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-report-'))
    const stale = join(scratch, 'stale.md')
    writeFileSync(stale, '# Domain surface: Fixture\nwrong\n')
    const run = ldx(['report', '--check', '--report', stale])
    expect(run.code).toBe(1)
    expect(run.out).toContain('out of date')
    expect(run.err).toContain('line 2 differs')
  })

  it('is idempotent: the second write changes nothing', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-report-'))
    const target = join(scratch, 'nested', 'report.md')
    const first = JSON.parse(ldx(['report', '--write', '--report', target, '-o', 'json']).out) as {
      changed: boolean
    }
    const second = JSON.parse(ldx(['report', '--write', '--report', target, '-o', 'json']).out) as {
      changed: boolean
    }
    expect([first.changed, second.changed]).toEqual([true, false])
    expect(ldx(['report', '--check', '--report', target]).code).toBe(0)
  })
})

describe('diff', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'ldx-diff-'))
  const base = join(scratch, 'base.json')

  beforeAll(() => {
    const graph = JSON.parse(readFileSync(join(repoRoot, '.ldx/graph.json'), 'utf8')) as {
      nodes: ReadonlyArray<{ id: string }>
    }
    writeFileSync(
      base,
      JSON.stringify({
        ...graph,
        nodes: graph.nodes.filter((node) => node.id !== 'Fixture.Payment.isSettled'),
      }),
    )
  })

  it('exits 0 without --exit-code even when something changed', () => {
    expect(ldx(['diff', base]).code).toBe(0)
  })

  it('exits 1 with --exit-code when the surface changed', () => {
    const run = ldx(['diff', base, '--exit-code'])
    expect(run.code).toBe(1)
    expect(run.out).toContain('1 added')
  })

  it('exits 0 against itself', () => {
    const run = ldx(['diff', join(repoRoot, '.ldx/graph.json'), '--exit-code'])
    expect(run.code).toBe(0)
    expect(run.out).toContain('No change to the domain surface.')
  })

  it('refuses a graph it cannot read', () => {
    const wrong = join(scratch, 'wrong.json')
    writeFileSync(wrong, JSON.stringify({ schemaVersion: 99, nodes: [], edges: [] }))
    expect(ldx(['diff', wrong]).code).toBe(9)
  })
})

describe('list and deps page and project', () => {
  it('says how many there are in total when it hands back a page', () => {
    const body = JSON.parse(ldx(['list', '-o', 'json', '--limit', '3']).out) as {
      items: ReadonlyArray<unknown>
      total: number
      truncated: boolean
      next_offset: number
    }
    expect(body).toMatchObject({ total: 29, truncated: true, next_offset: 3 })
    expect(body.items.length).toBe(3)
  })

  it('keeps only the fields asked for', () => {
    const body = JSON.parse(ldx(['list', '-o', 'json', '--fields', 'id,kind', '--limit', '1']).out) as {
      items: ReadonlyArray<Record<string, unknown>>
    }
    expect(Object.keys(body.items[0] ?? {})).toEqual(['id', 'kind'])
    expect(ldx(['list', '--fields', 'nope']).code).toBe(2)
  })

  it('writes one record per line as ndjson', () => {
    const run = ldx(['list', '-o', 'ndjson', '--kind', 'structure'])
    const records = run.out.trimEnd().split('\n').map((line) => JSON.parse(line) as { kind: string })
    expect(records.length).toBe(6)
    expect(records.every((record) => record.kind === 'structure')).toBe(true)
  })

  it('answers what a change to a declaration would reach', () => {
    const body = JSON.parse(ldx(['deps', 'Fixture.Quantity', '--direction', 'upstream', '-o', 'json']).out) as {
      total: number
      items: ReadonlyArray<{ id: string }>
    }
    expect(body.total).toBeGreaterThan(10)
    expect(body.items.map((item) => item.id)).toContain('Fixture.transition_respects_rules')
  })
})

describe('export', () => {
  it('writes Mermaid by default and Graphviz on request', () => {
    expect(ldx(['export', '--focus', 'Fixture.Order', '--depth', '1']).out).toContain('flowchart LR')
    expect(ldx(['export', '-o', 'dot']).out).toContain('digraph domain {')
    expect(ldx(['export', '-o', 'markdown', '--focus', 'Fixture.Order', '--depth', '1']).out).toMatch(
      /^```mermaid[\s\S]*```\n$/,
    )
  })

  it('narrows to a module', () => {
    const body = JSON.parse(ldx(['export', '-o', 'json', '--module', '^Fixture\\.Core$', '--depth', '8']).out) as {
      nodes: ReadonlyArray<{ module: string }>
    }
    expect(body.nodes.length).toBe(6)
    expect(new Set(body.nodes.map((node) => node.module))).toEqual(new Set(['Fixture.Core']))
  })
})

describe('build', () => {
  it('writes a viewer that carries its own graph, next to the files it needs', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'ldx-site-')), 'site')
    const run = ldx(['build', '--out', out])
    expect(run.code).toBe(0)
    expect(readdirSync(out).sort()).toEqual(['assets', 'graph.json', 'index.html'])
    expect(readFileSync(join(out, 'graph.json'), 'utf8')).toBe(
      readFileSync(join(repoRoot, '.ldx/graph.json'), 'utf8'),
    )
    // Nothing absolute, so the site works under any path prefix.
    expect(readFileSync(join(out, 'index.html'), 'utf8')).not.toMatch(/(src|href)="\//)
  })

  it('takes a relative --out against the directory it was run in', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-site-'))
    const run = ldx(['build', '--out', 'nested/site', '--graph', join(repoRoot, '.ldx/graph.json')], scratch)
    expect(run.code).toBe(0)
    expect(readdirSync(join(scratch, 'nested/site'))).toContain('index.html')
  })
})

describe('init', () => {
  it('writes a configuration and a workflow, and leaves them alone the second time', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-init-'))
    writeFileSync(join(scratch, 'lakefile.toml'), 'name = "demo"\ndefaultTargets = ["Demo"]\n')
    writeFileSync(join(scratch, '.gitignore'), 'node_modules/\n')

    const first = JSON.parse(ldx(['init', '--ci', 'github', '-o', 'json'], scratch).out) as {
      written: ReadonlyArray<string>
      rootModule: string
    }
    expect(first.rootModule).toBe('Demo')
    expect(first.written).toEqual([
      'ldx.config.json',
      '.github/workflows/domain-surface.yml',
      '.gitignore',
    ])
    expect(readFileSync(join(scratch, '.gitignore'), 'utf8')).toBe('node_modules/\n.ldx/\n')

    const config = JSON.parse(readFileSync(join(scratch, 'ldx.config.json'), 'utf8')) as {
      rootModule: string
      rules: ReadonlyArray<{ type: string }>
    }
    expect(config.rootModule).toBe('Demo')
    expect(config.rules.map((rule) => rule.type)).toEqual([
      'forbidden-declaration',
      'forbidden-cycle',
      'required-dependent',
    ])

    const second = JSON.parse(ldx(['init', '--ci', 'github', '-o', 'json'], scratch).out) as {
      written: ReadonlyArray<string>
      skipped: ReadonlyArray<string>
      changed: boolean
    }
    expect(second).toMatchObject({ written: [], changed: false })
    expect(second.skipped.length).toBe(2)
  })

  it('refuses a CI system it does not know', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-init-'))
    writeFileSync(join(scratch, 'lakefile.toml'), 'name = "demo"\ndefaultTargets = ["Demo"]\n')
    expect(ldx(['init', '--ci', 'jenkins'], scratch).code).toBe(2)
  })

  it('says what to pass when it cannot tell which module to extract', () => {
    const run = ldx(['init'], mkdtempSync(join(tmpdir(), 'ldx-bare-')))
    expect(run.code).toBe(7)
    expect(run.err).toContain('--root')
  })
})

describe('the rules a project writes itself', () => {
  it('reports a broken rule with the line it is on, and exits 1', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-rules-'))
    const config = join(scratch, 'ldx.config.json')
    writeFileSync(
      config,
      JSON.stringify({
        graph: join(repoRoot, '.ldx/graph.json'),
        sourceRoot: join(repoRoot, 'fixtures'),
        rules: [
          {
            name: 'no-axioms',
            type: 'forbidden-declaration',
            where: { kind: ['axiom'] },
          },
        ],
      }),
    )
    const run = ldx(['check', '-c', config, '--skip-report'], repoRoot)
    expect(run.code).toBe(1)
    expect(run.out).toContain('1 errors, 0 warnings, 0 notes')
    expect(run.out).toContain('fixtures/Fixture/Inventory.lean:38')
  })

  it('exits 7 and says where the configuration is wrong', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-rules-'))
    const config = join(scratch, 'ldx.config.json')
    writeFileSync(config, JSON.stringify({ rules: [{ name: 'x', type: 'nonsense' }] }))
    const run = ldx(['check', '-c', config])
    expect(run.code).toBe(7)
    expect(run.err).toContain('rules[0].type: unknown rule type "nonsense"')
  })
})

describe('the flag surface', () => {
  it('lets no command shadow a global flag', () => {
    const globals = new Set(GLOBAL_ARGS.flatMap((spec) => [spec.name, spec.short]))
    const clashes = COMMANDS.flatMap((command) =>
      command.args
        .flatMap((spec) => [spec.name, spec.short])
        .filter((name) => name !== undefined && globals.has(name))
        .map((name) => `${command.name} ${name as string}`),
    )
    // `ldx extract --output FILE` once meant a path and read the format's default.
    expect(clashes).toEqual([])
  })

  it('declares in its schema every flag it accepts, and no others', () => {
    const document = JSON.parse(ldx(['schema']).out) as {
      global_args: ReadonlyArray<{ name: string }>
      commands: ReadonlyArray<{ name: string; args: ReadonlyArray<{ name: string }> }>
    }
    expect(document.global_args.map((spec) => spec.name)).toEqual(GLOBAL_ARGS.map((spec) => spec.name))
    for (const command of COMMANDS) {
      const declared = document.commands.find((entry) => entry.name === command.name)
      expect(declared?.args.map((spec) => spec.name)).toEqual([
        ...command.positional.map((slot) => slot.name),
        ...command.args.map((spec) => spec.name),
      ])
    }
  })
})

describe('extract', () => {
  const stub = (): { bin: string; exe: string } => {
    const home = mkdtempSync(join(tmpdir(), 'ldx-lake-'))
    const bin = join(home, 'bin')
    mkdirSync(bin)
    // A Lake that answers the three things the extractor needs, and an
    // extractor that writes the graph this repository already has.
    writeFileSync(
      join(bin, 'lake'),
      `#!/bin/sh\ncase "$1" in\n  --version) echo "Lake version 5.0.0" ;;\n  build) : ;;\n  env) shift; exec "$@" ;;\n  *) echo "stub lake: $*" >&2; exit 1 ;;\nesac\n`,
      { mode: 0o755 },
    )
    const exe = join(home, 'ldx-extractor')
    writeFileSync(
      exe,
      `#!/bin/sh\nwhile [ $# -gt 0 ]; do\n  case "$1" in --output) out="$2"; shift 2 ;; *) shift ;; esac\ndone\ncp '${join(repoRoot, '.ldx/graph.json')}' "$out"\n`,
      { mode: 0o755 },
    )
    return { bin, exe }
  }

  const nodeOnly = dirname(process.execPath)

  it('writes the graph where --out says, not where a global flag defaulted', () => {
    const { bin, exe } = stub()
    const out = join(mkdtempSync(join(tmpdir(), 'ldx-out-')), 'nested', 'graph.json')
    const run = ldx(['extract', '--exe', exe, '--out', out], repoRoot, { PATH: `${bin}:${process.env.PATH as string}` })
    expect(run.code).toBe(0)
    expect(run.out.trim()).toBe(`187 declarations, 1102 dependencies → ${out}`)
    expect(existsSync(out)).toBe(true)
    expect(existsSync(join(repoRoot, 'auto'))).toBe(false)
  })

  it('takes a relative --out against the directory it was run in', () => {
    const { bin, exe } = stub()
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-out-'))
    const run = ldx(
      ['extract', '--exe', exe, '--out', 'graph.json', '-c', join(repoRoot, 'ldx.config.json')],
      scratch,
      { PATH: `${bin}:${process.env.PATH as string}` },
    )
    expect(run.code).toBe(0)
    expect(existsSync(join(scratch, 'graph.json'))).toBe(true)
  })

  it('still reads -o as the output format', () => {
    const { bin, exe } = stub()
    const out = join(mkdtempSync(join(tmpdir(), 'ldx-out-')), 'graph.json')
    const args = ['extract', '--exe', exe, '--out', out, '-o', 'json']
    const first = JSON.parse(ldx(args, repoRoot, { PATH: `${bin}:${process.env.PATH as string}` }).out) as {
      declarations: number
      edges: number
      changed: boolean
    }
    expect(first).toMatchObject({ declarations: 187, edges: 1102, changed: true })
    const again = JSON.parse(ldx(args, repoRoot, { PATH: `${bin}:${process.env.PATH as string}` }).out) as {
      changed: boolean
    }
    expect(again.changed).toBe(false)
  })

  it('writes to the configured graph when told nothing else', () => {
    const { bin, exe } = stub()
    const scratch = mkdtempSync(join(tmpdir(), 'ldx-out-'))
    writeFileSync(
      join(scratch, 'ldx.config.json'),
      JSON.stringify({ rootModule: 'Fixture', graph: 'out/g.json', report: false }),
    )
    const run = ldx(['extract', '--exe', exe], scratch, { PATH: `${bin}:${process.env.PATH as string}` })
    expect(run.code).toBe(0)
    expect(existsSync(join(scratch, 'out/g.json'))).toBe(true)
  })

  it('exits 5 with how to install Lean when lake is not on PATH', () => {
    const run = ldx(['extract'], repoRoot, { PATH: nodeOnly })
    expect(run.code).toBe(5)
    expect(run.err).toContain('lake is not on PATH')
    expect(run.err).toContain('elan')
  })
})
