import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { diffGraphs, renderDiffMarkdown, summarize, summaryLine } from '../../core/diff'
import { renderReport } from '../../core/report'
import { evaluate, SEVERITIES, type Finding, type Severity } from '../../core/rules'
import type { DomainGraph } from '../../core/types'
import { text, truth } from '../args'
import { type CommandSpec, type Context } from '../command'
import { FINDINGS_EXIT, LdxError } from '../errors'
import { loadGraph, locate, readJson, relative, SCHEMA_VERSION, staleness } from '../project'
import { surface } from '../../core/surface'

function graphOf(context: Context): DomainGraph {
  const graph = loadGraph(context.config)
  const stale = staleness(context.config, graph)
  if (stale !== null) context.out.warn(stale)
  return graph
}

export const report: CommandSpec = {
  name: 'report',
  summary: 'Write the committed snapshot of the domain surface',
  usage: 'ldx report [--write | --check]',
  effects: 'idempotent',
  outputKind: 'opaque',
  mediaType: 'text/markdown',
  formats: ['markdown', 'json'],
  defaultFormat: 'markdown',
  args: [
    { name: '--write', short: '-w', type: 'boolean', description: 'Write the report to its configured path' },
    { name: '--check', type: 'boolean', description: 'Exit 1 when the committed report is out of date' },
    { name: '--report', type: 'path', placeholder: 'FILE', description: 'Use this path instead of the configured one' },
  ],
  positional: [],
  outcomes: [FINDINGS_EXIT],
  examples: ['ldx report --write', 'ldx report --check'],
  run(context) {
    const body = renderReport(graphOf(context))
    const path = context.config.report
    const checking = truth(context.args, '--check')
    const writing = truth(context.args, '--write')

    if (!checking && !writing) {
      context.out.emit({ markdown: () => body, json: () => ({ report: body, path }) })
      return 0
    }
    if (path === null)
      throw new LdxError(
        'config_invalid',
        'this project keeps no committed report',
        'Set "report" to a path in ldx.config.json, or pass `--report FILE`.',
      )
    const committed = existsSync(path) ? readFileSync(path, 'utf8') : null
    const current = committed === body

    if (checking) {
      const where = relative(context.config.root, path)
      context.out.emit({
        json: () => ({ path, current, difference: current ? null : difference(committed, body) }),
        markdown: () =>
          current
            ? `${where} is up to date.`
            : `${where} is out of date. Run \`ldx report --write\` and commit it.`,
      })
      if (current) return 0
      if (!context.out.structured)
        context.out.note(
          committed === null
            ? `${where} does not exist yet.`
            : `${where}: ${difference(committed, body) ?? ''}`,
        )
      return FINDINGS_EXIT
    }

    mkdirSync(dirname(path), { recursive: true })
    if (!current) writeFileSync(path, body)
    context.out.emit({
      json: () => ({ path, changed: !current }),
      markdown: () =>
        current
          ? `${relative(context.config.root, path)} was already up to date.`
          : `Wrote ${relative(context.config.root, path)}.`,
    })
    return 0
  },
}

/** Where two reports first disagree, which is what a reviewer needs to look at. */
function difference(committed: string | null, current: string): string | null {
  if (committed === null) return 'the report has never been written'
  const was = committed.split('\n')
  const now = current.split('\n')
  for (let at = 0; at < Math.max(was.length, now.length); at += 1)
    if (was[at] !== now[at])
      return `line ${at + 1} differs: committed ${JSON.stringify(was[at] ?? '(end of file)')}, extracted ${JSON.stringify(now[at] ?? '(end of file)')}`
  return null
}

export const check: CommandSpec = {
  name: 'check',
  summary: 'Validate the domain model against the rules in ldx.config.json',
  usage: 'ldx check [--fail-on error|warn|info]',
  effects: 'read_only',
  outputKind: 'data',
  cardinality: 'single',
  formats: ['text', 'json', 'markdown', 'github'],
  defaultFormat: 'text',
  args: [
    {
      name: '--fail-on',
      type: 'string',
      default: 'error',
      placeholder: 'SEVERITY',
      description: 'Lowest severity that exits 1 (error, warn, info)',
    },
    { name: '--skip-report', type: 'boolean', description: 'Do not check the committed report' },
    { name: '--report', type: 'path', placeholder: 'FILE', description: 'Use this report path' },
  ],
  positional: [],
  fields: [
    { name: 'project', type: 'string' },
    { name: 'ok', type: 'boolean' },
    { name: 'rules', type: 'integer', description: 'How many rules ran' },
    { name: 'findings', type: 'array', items: { type: 'object' } },
    { name: 'report', type: 'object', nullable: true },
  ],
  outcomes: [FINDINGS_EXIT],
  examples: ['ldx check', 'ldx check -o github', 'ldx check --fail-on warn'],
  run(context) {
    const graph = graphOf(context)
    const failOn = text(context.args, '--fail-on') ?? 'error'
    if (!SEVERITIES.includes(failOn as Severity))
      throw new LdxError('usage', `--fail-on must be one of ${SEVERITIES.join(', ')}`)
    const threshold = SEVERITIES.indexOf(failOn as Severity)

    const rules = context.config.rules
    const findings = evaluate(graph, rules)
    const reportState = truth(context.args, '--skip-report') ? null : reportStatus(context, graph)
    const failing =
      findings.filter((finding) => SEVERITIES.indexOf(finding.severity) <= threshold).length > 0 ||
      reportState?.current === false
    const counts = Object.fromEntries(
      SEVERITIES.map((severity) => [severity, findings.filter((f) => f.severity === severity).length]),
    )

    context.out.emit({
      json: () => ({
        project: graph.projectName,
        ok: !failing,
        rules: rules.length,
        declarations: surface(graph).nodes.length,
        counts,
        // Paths a consumer can open: relative to where the command ran.
        findings: findings.map((finding) => ({
          ...finding,
          source:
            finding.source === null
              ? null
              : { ...finding.source, path: locate(context.config, context.cwd, finding.source.path) },
        })),
        report:
          reportState === null
            ? null
            : { ...reportState, path: relative(context.cwd, reportState.path) },
      }),
      text: () => textReport(context, graph, rules.length, findings, reportState, counts),
      markdown: () => markdownReport(graph, findings, reportState, counts),
      github: () => githubReport(context, findings, reportState),
    })
    return failing ? FINDINGS_EXIT : 0
  },
}

interface ReportStatus {
  path: string
  current: boolean
  exists: boolean
}

/** An absent report is only a failure once a project has decided to keep one. */
function reportStatus(context: Context, graph: DomainGraph): ReportStatus | null {
  const path = context.config.report
  if (path === null) return null
  const exists = existsSync(path)
  if (!exists && context.config.source === null) return null
  return { path, exists, current: exists && readFileSync(path, 'utf8') === renderReport(graph) }
}

function textReport(
  context: Context,
  graph: DomainGraph,
  rules: number,
  findings: ReadonlyArray<Finding>,
  reportState: ReportStatus | null,
  counts: Record<string, number>,
): string {
  const { bold, dim, red, yellow, green, cyan } = context.out.colour
  const mark: Record<Severity, string> = { error: red('✗'), warn: yellow('!'), info: cyan('i') }
  const lines = [
    bold(graph.projectName) + dim(`  ${surface(graph).nodes.length} declarations, ${rules} rules`),
    '',
  ]

  if (rules === 0)
    lines.push(
      dim('  No rules configured. Run `ldx init` to start with a rule set.'),
      '',
    )
  const byRule = new Map<string, Array<Finding>>()
  for (const finding of findings) {
    const bucket = byRule.get(finding.rule)
    if (bucket === undefined) byRule.set(finding.rule, [finding])
    else bucket.push(finding)
  }
  for (const [rule, group] of byRule) {
    const worst = group[0] as Finding
    lines.push(`  ${mark[worst.severity]} ${bold(rule)}${worst.comment === null ? '' : dim(`  ${worst.comment}`)}`)
    for (const finding of group) {
      lines.push(`      ${finding.message}`)
      if (finding.source !== null)
        lines.push(dim(`      ${locate(context.config, context.cwd, finding.source.path)}:${finding.source.line}`))
    }
    lines.push('')
  }
  if (findings.length === 0 && rules > 0) lines.push(`  ${green('✓')} ${rules} rules pass`, '')

  if (reportState !== null)
    lines.push(
      reportState.current
        ? `  ${green('✓')} ${relative(context.config.root, reportState.path)} is up to date`
        : `  ${red('✗')} ${relative(context.config.root, reportState.path)} is out of date — run \`ldx report --write\``,
      '',
    )

  const summary = `${counts['error'] ?? 0} errors, ${counts['warn'] ?? 0} warnings, ${counts['info'] ?? 0} notes`
  lines.push(findings.length === 0 ? green(summary) : bold(summary))
  return lines.join('\n')
}

function markdownReport(
  graph: DomainGraph,
  findings: ReadonlyArray<Finding>,
  reportState: ReportStatus | null,
  counts: Record<string, number>,
): string {
  const lines = [`## Domain check: ${graph.projectName}`, '']
  if (findings.length === 0) lines.push('All rules pass.', '')
  else {
    lines.push(
      `${counts['error'] ?? 0} errors, ${counts['warn'] ?? 0} warnings, ${counts['info'] ?? 0} notes.`,
      '',
      '| severity | rule | declaration | detail |',
      '| --- | --- | --- | --- |',
      ...findings.map(
        (finding) =>
          `| ${finding.severity} | \`${finding.rule}\` | \`${finding.declaration}\` | ${finding.message} |`,
      ),
      '',
    )
  }
  if (reportState !== null && !reportState.current)
    lines.push('The committed domain report is out of date. Run `ldx report --write`.', '')
  return lines.join('\n')
}

/** GitHub turns these into annotations on the pull request's changed lines. */
function githubReport(
  context: Context,
  findings: ReadonlyArray<Finding>,
  reportState: ReportStatus | null,
): string {
  const level: Record<Severity, string> = { error: 'error', warn: 'warning', info: 'notice' }
  const lines = findings.map((finding) => {
    const place =
      finding.source === null
        ? ''
        : `file=${locate(context.config, context.cwd, finding.source.path)},line=${finding.source.line},`
    return `::${level[finding.severity]} ${place}title=${finding.rule}::${finding.message}`
  })
  if (reportState !== null && !reportState.current)
    lines.push(
      `::error file=${relative(context.cwd, reportState.path)},title=domain-report::The committed domain report is out of date. Run \`ldx report --write\`.`,
    )
  return lines.join('\n')
}

export const diff: CommandSpec = {
  name: 'diff',
  summary: 'Compare two extracted graphs and say what changed in the domain',
  usage: 'ldx diff <before.json> [after.json]',
  effects: 'read_only',
  outputKind: 'data',
  cardinality: 'single',
  formats: ['text', 'json', 'markdown'],
  defaultFormat: 'text',
  args: [
    { name: '--exit-code', type: 'boolean', description: 'Exit 1 when the domain surface changed' },
  ],
  positional: [
    { name: 'before', required: true, description: 'The graph to compare against' },
    { name: 'after', required: false, description: 'The graph to compare (default: the configured one)' },
  ],
  fields: [
    { name: 'changes', type: 'array', items: { type: 'object' } },
    { name: 'summary', type: 'object' },
    { name: 'changed', type: 'boolean' },
  ],
  outcomes: [FINDINGS_EXIT],
  examples: ['ldx diff base.json -o markdown', 'ldx diff base.json head.json --exit-code'],
  run(context) {
    const [beforePath, afterPath] = context.args.positional
    const before = readGraph(beforePath as string)
    const after =
      afterPath === undefined ? loadGraph(context.config) : readGraph(afterPath)
    const changes = diffGraphs(before, after)
    const summary = summarize(changes)

    context.out.emit({
      json: () => ({ changed: changes.length > 0, summary, changes }),
      markdown: () => renderDiffMarkdown(changes, before, after),
      text: () =>
        changes.length === 0
          ? 'No change to the domain surface.'
          : [
              summaryLine(summary),
              '',
              ...changes.map((change) => `  ${change.change.padEnd(20)} ${change.declaration}`),
            ].join('\n'),
    })
    return truth(context.args, '--exit-code') && changes.length > 0 ? FINDINGS_EXIT : 0
  },
}

function readGraph(path: string): DomainGraph {
  const graph = readJson(path) as unknown as DomainGraph
  if (graph.schemaVersion !== SCHEMA_VERSION)
    throw new LdxError('graph_unsupported', `${path} has schema version ${String(graph.schemaVersion)}`)
  return graph
}
