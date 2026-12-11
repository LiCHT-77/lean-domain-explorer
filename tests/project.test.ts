import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LdxError } from '../cli/errors'
import {
  extractorArgs,
  inferRootModule,
  loadConfig,
  loadGraph,
  locate,
  sourcePaths,
  staleness,
} from '../cli/project'
import { loadGraph as fixtureGraph, repoRoot } from './graph'

function hintOf(run: () => unknown): string | null {
  try {
    run()
  } catch (cause) {
    return cause instanceof LdxError ? cause.hint : null
  }
  throw new Error('it did not fail')
}

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'ldx-project-'))
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), body)
  }
  return root
}

describe('inferRootModule', () => {
  it('reads the default target of a lakefile.toml', () => {
    expect(
      inferRootModule(project({ 'lakefile.toml': 'name = "demo"\ndefaultTargets = ["Demo"]\n' })),
    ).toBe('Demo')
  })

  it('falls back to the first library when there is no default target', () => {
    expect(
      inferRootModule(
        project({ 'lakefile.toml': 'name = "demo"\n\n[[lean_lib]]\nname = "DemoLib"\n' }),
      ),
    ).toBe('DemoLib')
  })

  it('reads a lakefile.lean, with or without the French quotes', () => {
    expect(inferRootModule(project({ 'lakefile.lean': 'lean_lib «Demo» where\n' }))).toBe('Demo')
    expect(inferRootModule(project({ 'lakefile.lean': 'lean_lib Demo where\n' }))).toBe('Demo')
  })

  it('answers null when there is nothing to read it from', () => {
    expect(inferRootModule(project({ 'README.md': 'hello' }))).toBeNull()
    expect(inferRootModule(project({ 'lakefile.toml': 'name = "demo"\n' }))).toBeNull()
  })
})

describe('loadConfig', () => {
  it('resolves every path against the configuration it was read from', () => {
    const root = project({
      'ldx.config.json': JSON.stringify({ rootModule: 'Demo', graph: 'out/g.json', report: 'doc/d.md' }),
      'nested/deep/.keep': '',
    })
    const config = loadConfig(join(root, 'nested/deep'))
    expect(config).toMatchObject({
      source: join(root, 'ldx.config.json'),
      root,
      project: root,
      rootModule: 'Demo',
      graph: join(root, 'out/g.json'),
      report: join(root, 'doc/d.md'),
    })
  })

  it('needs no configuration at all inside a Lake project', () => {
    const root = project({ 'lakefile.toml': 'defaultTargets = ["Demo"]\n' })
    expect(loadConfig(root)).toMatchObject({
      source: null,
      rootModule: 'Demo',
      graph: join(root, '.ldx/graph.json'),
      report: join(root, 'docs/domain-surface.md'),
    })
  })

  it('lets a flag win over the file', () => {
    const root = project({ 'ldx.config.json': JSON.stringify({ rootModule: 'Demo' }) })
    const config = loadConfig(root, { rootModule: 'Other', graph: 'elsewhere.json' })
    expect(config.rootModule).toBe('Other')
    expect(config.graph).toBe(join(root, 'elsewhere.json'))
  })

  it('reads "report": false as keeping no committed report', () => {
    const root = project({ 'ldx.config.json': JSON.stringify({ report: false }) })
    expect(loadConfig(root).report).toBeNull()
    expect(loadConfig(root, { report: 'forced.md' }).report).toBe(join(root, 'forced.md'))
  })

  it('says so when the configuration it was pointed at is not there', () => {
    expect(() => loadConfig(tmpdir(), { config: 'no-such-config.json' })).toThrow(LdxError)
  })

  it('reads the rules, and refuses a configuration that is not JSON', () => {
    const root = project({
      'ldx.config.json': JSON.stringify({
        rules: [{ name: 'a', type: 'forbidden-cycle' }],
      }),
    })
    expect(loadConfig(root).rules.map((rule) => rule.name)).toEqual(['a'])

    const broken = project({ 'ldx.config.json': '{ nope' })
    expect(() => loadConfig(broken)).toThrow('is not valid JSON')
  })

  it('reads this repository as a configured project', () => {
    const config = loadConfig(repoRoot)
    expect(config).toMatchObject({
      root: repoRoot,
      project: join(repoRoot, 'fixtures'),
      rootModule: 'Fixture',
      graph: join(repoRoot, '.ldx/graph.json'),
      report: join(repoRoot, 'fixtures/domain-surface.md'),
    })
    expect(config.rules.map((rule) => rule.name)).toEqual([
      'no-axioms',
      'no-module-cycles',
      'payment-does-not-reach-inventory',
      'types-have-laws',
    ])
  })
})

describe('extractorArgs', () => {
  it('passes the module, the source root and the output the extractor needs', () => {
    const config = loadConfig(repoRoot)
    expect(
      extractorArgs({ config, output: '/tmp/out.json', includeExternal: false, exe: null }),
    ).toEqual([
      '--root',
      'Fixture',
      '--source-root',
      join(repoRoot, 'fixtures'),
      '--name',
      'Fixture',
      '--pretty',
      '--output',
      '/tmp/out.json',
    ])
  })

  it('asks for the declarations outside the project only when told to', () => {
    const config = loadConfig(repoRoot)
    expect(
      extractorArgs({ config, output: 'o.json', includeExternal: true, exe: null }),
    ).toContain('--include-external')
  })

  it('refuses to guess the module to extract', () => {
    const config = loadConfig(project({ 'README.md': '' }))
    expect(
      hintOf(() => extractorArgs({ config, output: 'o.json', includeExternal: false, exe: null })),
    ).toContain('--root')
  })
})

describe('the graph on disk', () => {
  it('names the command that would write a missing one', () => {
    const config = loadConfig(repoRoot, { graph: 'nowhere.json' })
    expect(() => loadGraph(config)).toThrow('no extracted graph at')
    expect(hintOf(() => loadGraph(config))).toContain('ldx extract')
  })

  it('refuses a graph from a schema it does not read', () => {
    const root = project({ 'g.json': JSON.stringify({ schemaVersion: 99, nodes: [], edges: [] }) })
    expect(() => loadGraph(loadConfig(root, { graph: join(root, 'g.json') }))).toThrow(
      'schema version 99',
    )
  })

  it('knows which Lean files the graph came from', () => {
    const config = loadConfig(repoRoot)
    expect(sourcePaths(config, fixtureGraph())).toContain(
      join(repoRoot, 'fixtures/Fixture/Order.lean'),
    )
  })

  it('nudges when a source is newer than the graph, and stays quiet when it is not', () => {
    const graph = fixtureGraph()
    const root = project(
      Object.fromEntries([
        ['g.json', JSON.stringify(graph)],
        ...graph.sourceFiles.map((file) => [`src/${file.path}`, '-- a Lean file\n'] as const),
      ]),
    )
    const config = loadConfig(root, { graph: join(root, 'g.json') })
    const sources = sourcePaths({ ...config, sourceRoot: join(root, 'src') }, graph)
    const scoped = { ...config, sourceRoot: join(root, 'src') }

    const long = new Date(Date.now() - 600_000)
    for (const source of sources) utimesSync(source, long, long)
    expect(staleness(scoped, graph)).toBeNull()

    const now = new Date()
    utimesSync(sources[0] as string, now, now)
    expect(staleness(scoped, graph)).toContain('1 Lean source changed')
    expect(staleness(scoped, graph)).toContain('ldx extract')

    for (const source of sources) utimesSync(source, now, now)
    expect(staleness(scoped, graph)).toContain('6 Lean sources changed')
  })
})

describe('locate', () => {
  it('turns a path the graph records into one the terminal can open', () => {
    const config = loadConfig(repoRoot)
    expect(locate(config, repoRoot, 'Fixture/Order.lean')).toBe('fixtures/Fixture/Order.lean')
    expect(locate(config, join(repoRoot, 'fixtures'), 'Fixture/Order.lean')).toBe(
      'Fixture/Order.lean',
    )
    expect(locate(config, resolve('/elsewhere'), 'Fixture/Order.lean')).toBe(
      join(repoRoot, 'fixtures/Fixture/Order.lean'),
    )
  })
})
