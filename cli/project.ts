import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DomainGraph } from '../core/types'
import { parseRules, type Rule } from '../core/rules'
import { RuleError } from '../core/rules'
import { LdxError } from './errors'

export const CONFIG_NAME = 'ldx.config.json'
export const SCHEMA_VERSION = 1

export interface Config {
  /** Where the configuration was read from, or null when none was found. */
  readonly source: string | null
  readonly root: string
  readonly project: string
  readonly rootModule: string | null
  readonly sourceRoot: string
  readonly graph: string
  /** null when the project has said it keeps no committed report. */
  readonly report: string | null
  readonly rules: ReadonlyArray<Rule>
  readonly extractor: string | null
}

export interface Overrides {
  project?: string | undefined
  rootModule?: string | undefined
  graph?: string | undefined
  report?: string | undefined
  extractor?: string | undefined
  config?: string | undefined
}

export function loadConfig(cwd: string, overrides: Overrides = {}): Config {
  const source =
    overrides.config === undefined ? findUp(cwd, CONFIG_NAME) : resolve(cwd, overrides.config)
  if (source !== null && !existsSync(source))
    throw new LdxError('config_invalid', `${source} does not exist`)
  const raw = source === null ? {} : readJson(source)
  const root = source === null ? (findUp(cwd, 'lakefile.toml') ?? findUp(cwd, 'lakefile.lean')) : source
  const base = root === null ? cwd : dirname(root)
  const at = (value: unknown, fallback: string): string =>
    typeof value === 'string' ? resolve(base, value) : fallback

  const project = overrides.project !== undefined ? resolve(cwd, overrides.project) : at(raw['project'], base)
  let rules: ReadonlyArray<Rule> = []
  try {
    if (raw['rules'] !== undefined) rules = parseRules(raw['rules'], 'rules')
  } catch (cause) {
    if (cause instanceof RuleError)
      throw new LdxError('config_invalid', `${source ?? CONFIG_NAME}: ${cause.message}`)
    throw cause
  }

  return {
    source,
    root: base,
    project,
    rootModule:
      overrides.rootModule ??
      (typeof raw['rootModule'] === 'string' ? raw['rootModule'] : inferRootModule(project)),
    sourceRoot: at(raw['sourceRoot'], project),
    graph:
      overrides.graph !== undefined
        ? resolve(cwd, overrides.graph)
        : at(raw['graph'], join(base, '.ldx', 'graph.json')),
    report:
      overrides.report !== undefined
        ? resolve(cwd, overrides.report)
        : raw['report'] === false
          ? null
          : at(raw['report'], join(base, 'docs', 'domain-surface.md')),
    rules,
    extractor:
      overrides.extractor !== undefined
        ? resolve(cwd, overrides.extractor)
        : typeof raw['extractor'] === 'string'
          ? resolve(base, raw['extractor'])
          : null,
  }
}

export function loadGraph(config: Config): DomainGraph {
  if (!existsSync(config.graph))
    throw new LdxError(
      'graph_missing',
      `no extracted graph at ${config.graph}`,
      'Run `ldx extract` to build one from the Lean sources.',
    )
  const graph = readJson(config.graph) as unknown as DomainGraph
  if (graph.schemaVersion !== SCHEMA_VERSION)
    throw new LdxError(
      'graph_unsupported',
      `${config.graph} has schema version ${String(graph.schemaVersion)}, this build reads ${SCHEMA_VERSION}`,
      'Run `ldx extract` to rewrite it.',
    )
  return graph
}

export function sourcePaths(config: Config, graph: DomainGraph): ReadonlyArray<string> {
  return graph.sourceFiles.map((file) => resolve(config.sourceRoot, file.path))
}

/** Advice, never a failure: the graph may simply be what the reader wants. */
export function staleness(config: Config, graph: DomainGraph): string | null {
  const extracted = statSync(config.graph).mtimeMs
  const newer = sourcePaths(config, graph).filter(
    (path) => existsSync(path) && statSync(path).mtimeMs > extracted,
  )
  if (newer.length === 0) return null
  const first = newer[0] as string
  return `${newer.length} Lean source${newer.length === 1 ? '' : 's'} changed since the graph was extracted (${relative(config.root, first)}${newer.length === 1 ? '' : ', …'}). Run \`ldx extract\`.`
}

export interface ExtractRequest {
  readonly config: Config
  readonly output: string
  readonly includeExternal: boolean
  readonly exe: string | null
}

/** The argv for the extractor, kept separate from running it so it can be tested. */
export function extractorArgs(request: ExtractRequest): ReadonlyArray<string> {
  const { config } = request
  if (config.rootModule === null)
    throw new LdxError(
      'config_invalid',
      `could not tell which module to extract from ${config.project}`,
      'Pass `--root <RootModule>`, or set "rootModule" in ldx.config.json.',
    )
  return [
    '--root',
    config.rootModule,
    '--source-root',
    config.sourceRoot,
    '--name',
    config.rootModule,
    '--pretty',
    '--output',
    request.output,
    ...(request.includeExternal ? ['--include-external'] : []),
  ]
}

export interface Runner {
  (command: string, args: ReadonlyArray<string>, cwd: string): { status: number | null; error?: Error }
}

const run: Runner = (command, args, cwd) => {
  const result = spawnSync(command, [...args], { cwd, stdio: ['ignore', 'inherit', 'inherit'] })
  return result.error === undefined
    ? { status: result.status }
    : { status: result.status, error: result.error }
}

export function extract(
  request: ExtractRequest,
  note: (message: string) => void,
  runner: Runner = run,
): string {
  const { config } = request
  const args = extractorArgs(request)
  const exe = request.exe ?? buildExtractor(config, note, runner)
  mkdirSync(dirname(request.output), { recursive: true })

  note(`lake build ${config.rootModule as string}`)
  const built = runner('lake', ['build', config.rootModule as string], config.project)
  if (built.error !== undefined) throw missingLake(built.error)
  if (built.status !== 0)
    throw new LdxError(
      'extract_failed',
      `\`lake build ${config.rootModule as string}\` failed in ${config.project}`,
      'The extractor reads the compiled modules, so the project has to build first.',
    )

  note(`extracting ${config.rootModule as string}`)
  const extracted = runner('lake', ['env', exe, ...args], config.project)
  if (extracted.error !== undefined) throw missingLake(extracted.error)
  if (extracted.status !== 0)
    throw new LdxError('extract_failed', `the extractor failed in ${config.project}`)
  return request.output
}

/**
 * Lean reads only the `.olean` files its own toolchain wrote, so the extractor
 * is built once per toolchain next to a copy of its source rather than shared.
 */
export function buildExtractor(config: Config, note: (message: string) => void, runner: Runner): string {
  const toolchain = projectToolchain(config.project)
  const inPlace = config.extractor !== null
  const directory = inPlace ? (config.extractor as string) : cacheDirectory(toolchain)
  const exe = join(directory, '.lake', 'build', 'bin', process.platform === 'win32' ? 'ldx.exe' : 'ldx')

  if (!inPlace) {
    const packaged = packagedExtractor()
    if (!existsSync(directory) || newerThan(packaged, directory)) {
      note(`preparing the extractor for ${toolchain} in ${directory}`)
      mkdirSync(dirname(directory), { recursive: true })
      cpSync(packaged, directory, { recursive: true, filter: (path) => !path.includes('.lake') })
      writeFileSync(join(directory, 'lean-toolchain'), `${toolchain}\n`)
    }
  }
  if (existsSync(exe) && !newerThan(join(directory, 'LeanDomainExplorer'), exe)) return exe

  note('lake build ldx')
  const built = runner('lake', ['build', 'ldx'], directory)
  if (built.error !== undefined) throw missingLake(built.error)
  if (built.status !== 0)
    throw new LdxError('extract_failed', `could not build the extractor in ${directory}`)
  return exe
}

function cacheDirectory(toolchain: string): string {
  const base =
    process.env['LDX_CACHE'] ??
    process.env['XDG_CACHE_HOME'] ??
    (homedir() === '' ? tmpdir() : join(homedir(), '.cache'))
  return join(base, 'lean-domain-explorer', toolchain.replaceAll(/[^A-Za-z0-9._-]/g, '-'))
}

function packagedExtractor(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  for (const candidate of [resolve(here, '..', 'extractor'), resolve(here, '..', '..', 'extractor')])
    if (existsSync(join(candidate, 'lakefile.toml'))) return candidate
  throw new LdxError('io', 'the packaged Lean extractor is missing from this install')
}

export function projectToolchain(project: string): string {
  const file = findUp(project, 'lean-toolchain')
  if (file !== null) return readFileSync(file, 'utf8').trim()
  try {
    return execFileSync('lake', ['--version'], { encoding: 'utf8' }).trim().split('\n')[0] as string
  } catch (cause) {
    throw missingLake(cause instanceof Error ? cause : new Error(String(cause)))
  }
}

export function inferRootModule(project: string): string | null {
  const toml = join(project, 'lakefile.toml')
  if (existsSync(toml)) {
    const text = readFileSync(toml, 'utf8')
    const targets = /^\s*defaultTargets\s*=\s*\[([^\]]*)\]/m.exec(text)
    const first = targets === null ? null : /"([^"]+)"/.exec(targets[1] as string)
    if (first !== null) return first[1] as string
    const library = /\[\[lean_lib\]\][^[]*?^\s*name\s*=\s*"([^"]+)"/ms.exec(text)
    if (library !== null) return library[1] as string
  }
  const lean = join(project, 'lakefile.lean')
  if (existsSync(lean)) {
    const found = /lean_lib\s+[«"]?([A-Za-z_][\w.']*)[»"]?/.exec(readFileSync(lean, 'utf8'))
    if (found !== null) return found[1] as string
  }
  return null
}

function missingLake(cause: Error): LdxError {
  if ('code' in cause && cause.code === 'ENOENT')
    return new LdxError(
      'toolchain_missing',
      'lake is not on PATH',
      'Install the Lean toolchain with elan: https://lean-lang.org/install/',
    )
  return new LdxError('extract_failed', cause.message)
}

export function findUp(from: string, name: string): string | null {
  let current = resolve(from)
  for (;;) {
    const candidate = join(current, name)
    if (existsSync(candidate)) return candidate
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

function newerThan(source: string, target: string): boolean {
  if (!existsSync(source) || !existsSync(target)) return true
  return statSync(source).mtimeMs > statSync(target).mtimeMs
}

export function readJson(path: string): Record<string, unknown> {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (cause) {
    throw new LdxError('io', `could not read ${path}: ${(cause as Error).message}`)
  }
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch (cause) {
    throw new LdxError('config_invalid', `${path} is not valid JSON: ${(cause as Error).message}`)
  }
}

export function relative(from: string, to: string): string {
  const prefix = from.endsWith('/') ? from : `${from}/`
  return isAbsolute(to) && to.startsWith(prefix) ? to.slice(prefix.length) : to
}

/**
 * A source path in the graph is relative to the Lean project; a path in the
 * output has to be relative to where the command runs, or neither an editor
 * nor a CI annotation can find it.
 */
export function locate(config: Config, cwd: string, path: string): string {
  return relative(cwd, resolve(config.sourceRoot, path))
}
