import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { initialExploration, toQuery } from '../../core/url'
import type { DomainGraph } from '../../core/types'
import { integer, text, truth } from '../args'
import { type CommandSpec } from '../command'
import { LdxError } from '../errors'
import {
  CONFIG_NAME,
  extract as runExtractor,
  inferRootModule,
  loadGraph,
  relative,
  sourcePaths,
} from '../project'
import { findEditor, openBrowser, startServer, viewerDirectory, watchSources } from '../serve'
import { declaration } from '../viewing'

export const extract: CommandSpec = {
  name: 'extract',
  summary: 'Build the domain graph from a Lean project',
  usage: 'ldx extract [--root RootModule] [--output FILE]',
  effects: 'idempotent',
  outputKind: 'data',
  cardinality: 'single',
  formats: ['text', 'json'],
  defaultFormat: 'text',
  args: [
    { name: '--project', type: 'path', placeholder: 'DIR', description: 'The Lake project to extract' },
    { name: '--root', type: 'string', placeholder: 'MODULE', description: 'Its root module' },
    { name: '--out', short: '-O', type: 'path', placeholder: 'FILE', description: 'Where to write the graph' },
    { name: '--include-external', type: 'boolean', description: 'Keep declarations from outside the project' },
    { name: '--extractor', type: 'path', placeholder: 'DIR', description: 'Build the Lean extractor from here' },
    { name: '--exe', type: 'path', placeholder: 'FILE', description: 'Use this already built extractor binary' },
  ],
  positional: [],
  fields: [
    { name: 'graph', type: 'string' },
    { name: 'declarations', type: 'integer' },
    { name: 'edges', type: 'integer' },
    { name: 'changed', type: 'boolean' },
  ],
  examples: ['ldx extract', 'ldx extract --root MyProject --out .ldx/graph.json'],
  run(context) {
    const asked = text(context.args, '--out')
    const output = asked === undefined ? context.config.graph : resolve(context.cwd, asked)
    const before = existsSync(output) ? readFileSync(output, 'utf8') : null
    runExtractor(
      {
        config: context.config,
        output,
        includeExternal: truth(context.args, '--include-external'),
        exe: text(context.args, '--exe') ?? null,
      },
      (message) => context.out.note(context.out.colour.dim(message)),
    )
    const graph = loadGraph({ ...context.config, graph: output })
    const changed = before !== readFileSync(output, 'utf8')
    context.out.emit({
      json: () => ({
        graph: output,
        project: graph.projectName,
        declarations: graph.nodes.length,
        edges: graph.edges.length,
        changed,
      }),
      text: () =>
        `${graph.nodes.length} declarations, ${graph.edges.length} dependencies → ${relative(context.config.root, output)}`,
    })
    return 0
  },
}

export const dev: CommandSpec = {
  name: 'dev',
  summary: 'Explore the domain in a browser, re-extracting as the Lean sources change',
  usage: 'ldx dev [declaration]',
  effects: 'read_only',
  outputKind: 'stream',
  streamFormat: 'ndjson',
  formats: ['text', 'ndjson'],
  defaultFormat: 'text',
  args: [
    { name: '--port', short: '-p', type: 'integer', default: 5180, placeholder: 'N', description: 'Port to listen on' },
    { name: '--host', type: 'string', default: '127.0.0.1', placeholder: 'HOST', description: 'Address to bind' },
    { name: '--open', type: 'boolean', description: 'Open a browser (default: when attached to a terminal)' },
    { name: '--watch', type: 'boolean', default: true, description: 'Re-extract when a Lean source changes' },
    { name: '--depth', type: 'integer', placeholder: 'N', description: 'Hops to draw around the declaration' },
  ],
  positional: [
    { name: 'declaration', required: false, description: 'Open the view focused on this declaration' },
  ],
  examples: ['ldx dev', 'ldx dev Fixture.Order --depth 1'],
  async run(context) {
    const viewer = viewerDirectory()
    const editor = findEditor(context.env)
    const watching = truth(context.args, '--watch')

    // Serving an explorer with nothing in it is never what the first run wanted.
    if (!existsSync(context.config.graph)) {
      context.out.note(context.out.colour.dim('no graph yet, extracting'))
      runExtractor(
        { config: context.config, output: context.config.graph, includeExternal: false, exe: null },
        (message) => context.out.note(context.out.colour.dim(message)),
      )
    }

    const server = await startServer({
      viewer,
      graph: context.config.graph,
      project: context.config.sourceRoot,
      host: text(context.args, '--host') ?? '127.0.0.1',
      port: integer(context.args, '--port') ?? 5180,
      editor,
      live: watching,
      note: (message) => context.out.note(context.out.colour.dim(message)),
    })

    const { bold, dim, cyan } = context.out.colour
    const target = context.args.positional[0]
    const link =
      target === undefined || !existsSync(context.config.graph)
        ? server.url
        : `${server.url}${queryFor(loadGraph(context.config), target, integer(context.args, '--depth'))}`
    context.out.note(`\n  ${bold('lean-domain-explorer')}  ${cyan(link)}`)
    context.out.note(dim(`  graph    ${relative(context.config.root, context.config.graph)}`))
    context.out.note(dim(`  editor   ${editor ?? 'not set (export EDITOR to jump to source)'}`))
    context.out.note(dim(`  sources  ${watching ? 'watching for changes' : 'not watched'}\n`))

    const wantsBrowser = context.args.flags.has('--open')
      ? truth(context.args, '--open')
      : context.interactive
    if (wantsBrowser) openBrowser(link)

    let stop: (() => void) | null = null
    if (watching && existsSync(context.config.graph)) {
      let running = false
      stop = watchSources(sourcePaths(context.config, loadGraph(context.config)), () => {
        if (running) return
        running = true
        try {
          runExtractor(
            { config: context.config, output: context.config.graph, includeExternal: false, exe: null },
            (message) => context.out.note(dim(message)),
          )
          server.reload()
          context.out.note(dim('  graph updated'))
        } catch (cause) {
          context.out.warn(cause instanceof Error ? cause.message : String(cause))
        } finally {
          running = false
        }
      })
    }

    await new Promise<void>((settle) => {
      const quit = () => {
        stop?.()
        void server.close().then(settle)
      }
      process.once('SIGINT', quit)
      process.once('SIGTERM', quit)
    })
    return 0
  },
}

function queryFor(graph: DomainGraph, target: string, depth: number | undefined): string {
  const focus = declaration(graph, target)
  const base = initialExploration(graph)
  const query = toQuery(
    {
      ...base,
      selected: focus,
      options: { ...base.options, focus, depth: depth ?? base.options.depth },
    },
    graph,
  )
  return query === '' ? '' : `?${query}`
}

export const build: CommandSpec = {
  name: 'build',
  summary: 'Write a self-contained viewer you can publish',
  usage: 'ldx build [--out DIR]',
  effects: 'idempotent',
  outputKind: 'data',
  cardinality: 'single',
  formats: ['text', 'json'],
  defaultFormat: 'text',
  args: [
    { name: '--out', short: '-O', type: 'path', default: 'domain-site', placeholder: 'DIR', description: 'Where to write the site' },
  ],
  positional: [],
  fields: [
    { name: 'out', type: 'string' },
    { name: 'files', type: 'integer' },
  ],
  examples: ['ldx build --out public/domain'],
  run(context) {
    const graph = loadGraph(context.config)
    const out = resolve(context.cwd, text(context.args, '--out') ?? 'domain-site')
    mkdirSync(out, { recursive: true })
    cpSync(viewerDirectory(), out, { recursive: true })
    writeFileSync(join(out, 'graph.json'), readFileSync(context.config.graph))
    context.out.emit({
      json: () => ({ out, project: graph.projectName, declarations: graph.nodes.length }),
      text: () => `Wrote the viewer for ${graph.projectName} to ${relative(context.cwd, out)}/.`,
    })
    return 0
  },
}

const STARTER_RULES = [
  {
    name: 'no-axioms',
    type: 'forbidden-declaration',
    comment: 'An axiom is an assumption nothing checks any more.',
    where: { kind: ['axiom'] },
  },
  {
    name: 'no-module-cycles',
    type: 'forbidden-cycle',
    scope: 'module',
    comment: 'Two modules that need each other are one module.',
  },
  {
    name: 'types-have-laws',
    type: 'required-dependent',
    severity: 'warn',
    comment: 'A type nothing is proven about is a type the model does not constrain.',
    from: { kind: ['structure', 'inductive'] },
    to: { kind: ['theorem'] },
    transitive: true,
  },
]

const WORKFLOW = `name: domain surface

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  domain:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: leanprover/lean-action@v1
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - run: npx --yes lean-domain-explorer extract
      # Fails when a rule is broken, or when the committed domain report is
      # out of date. What changed is already in this pull request's diff of
      # that report, so there is nothing to post as a comment.
      - run: npx --yes lean-domain-explorer check --output github
`

export const init: CommandSpec = {
  name: 'init',
  summary: 'Write a starter configuration, and a CI workflow that enforces it',
  usage: 'ldx init [--ci github]',
  effects: 'idempotent',
  outputKind: 'data',
  cardinality: 'single',
  formats: ['text', 'json'],
  defaultFormat: 'text',
  args: [
    { name: '--ci', type: 'string', placeholder: 'SYSTEM', description: 'Also write a workflow: github' },
    { name: '--root', type: 'string', placeholder: 'MODULE', description: 'The root module to record' },
    { name: '--force', type: 'boolean', description: 'Overwrite files that already exist' },
  ],
  positional: [],
  fields: [
    { name: 'written', type: 'array', items: { type: 'string' } },
    { name: 'skipped', type: 'array', items: { type: 'string' } },
    { name: 'changed', type: 'boolean' },
  ],
  examples: ['ldx init --ci github'],
  run(context) {
    const root = context.cwd
    const rootModule = text(context.args, '--root') ?? inferRootModule(root)
    if (rootModule === null)
      throw new LdxError(
        'config_invalid',
        `could not tell which module to extract from ${root}`,
        'Pass `--root <RootModule>`, or run this inside a Lake project.',
      )
    const force = truth(context.args, '--force')
    const written: Array<string> = []
    const skipped: Array<string> = []
    const put = (path: string, body: string) => {
      const absolute = join(root, path)
      if (existsSync(absolute) && !force) {
        skipped.push(path)
        return
      }
      mkdirSync(dirname(absolute), { recursive: true })
      writeFileSync(absolute, body)
      written.push(path)
    }

    put(
      CONFIG_NAME,
      `${JSON.stringify(
        {
          rootModule,
          graph: '.ldx/graph.json',
          report: 'docs/domain-surface.md',
          rules: STARTER_RULES,
        },
        null,
        2,
      )}\n`,
    )
    const ci = text(context.args, '--ci')
    if (ci !== undefined) {
      if (ci !== 'github') throw new LdxError('usage', '--ci only knows "github"')
      put('.github/workflows/domain-surface.yml', WORKFLOW)
    }
    const ignore = join(root, '.gitignore')
    if (existsSync(ignore) && !readFileSync(ignore, 'utf8').split('\n').includes('.ldx/')) {
      appendFileSync(ignore, '.ldx/\n')
      written.push('.gitignore')
    }

    const { bold, dim, green } = context.out.colour
    context.out.emit({
      json: () => ({ written, skipped, changed: written.length > 0, rootModule }),
      text: () =>
        [
          ...written.map((path) => `  ${green('+')} ${path}`),
          ...skipped.map((path) => `  ${dim(`· ${path} exists, left alone`)}`),
          '',
          `Root module ${bold(rootModule)}. Next:`,
          '  ldx extract            build the graph',
          '  ldx report --write     write the report to commit',
          '  ldx dev                explore it',
        ].join('\n'),
    })
    return 0
  },
}
