import type { DeclKind, DomainGraph, EdgeKind } from './types'
import { surface, type Surface } from './surface'

export type Change =
  | { change: 'added'; declaration: string; kind: DeclKind; module: string; signature: string }
  | { change: 'removed'; declaration: string; kind: DeclKind; module: string; signature: string }
  | { change: 'signature'; declaration: string; before: string; after: string }
  | { change: 'kind'; declaration: string; before: DeclKind; after: DeclKind }
  | { change: 'moved'; declaration: string; before: string; after: string }
  | { change: 'dependency-added'; declaration: string; target: string; edges: ReadonlyArray<EdgeKind> }
  | { change: 'dependency-removed'; declaration: string; target: string }

export interface DiffSummary {
  added: number
  removed: number
  changed: number
  dependenciesAdded: number
  dependenciesRemoved: number
}

export function diffGraphs(before: DomainGraph, after: DomainGraph): ReadonlyArray<Change> {
  const old = surface(before)
  const now = surface(after)
  const was = new Map(old.nodes.map((node) => [node.id, node]))
  const is = new Map(now.nodes.map((node) => [node.id, node]))
  const changes: Array<Change> = []

  for (const node of now.nodes)
    if (!was.has(node.id))
      changes.push({
        change: 'added',
        declaration: node.id,
        kind: node.kind,
        module: node.module,
        signature: node.signature,
      })
  for (const node of old.nodes)
    if (!is.has(node.id))
      changes.push({
        change: 'removed',
        declaration: node.id,
        kind: node.kind,
        module: node.module,
        signature: node.signature,
      })

  for (const node of now.nodes) {
    const previous = was.get(node.id)
    if (previous === undefined) continue
    if (previous.kind !== node.kind)
      changes.push({ change: 'kind', declaration: node.id, before: previous.kind, after: node.kind })
    if (previous.signature !== node.signature)
      changes.push({
        change: 'signature',
        declaration: node.id,
        before: previous.signature,
        after: node.signature,
      })
    if (previous.module !== node.module)
      changes.push({ change: 'moved', declaration: node.id, before: previous.module, after: node.module })
  }

  for (const node of now.nodes) {
    if (!was.has(node.id)) continue
    changes.push(...dependencyChanges(old, now, node.id))
  }
  return changes
}

function dependencyChanges(old: Surface, now: Surface, id: string): ReadonlyArray<Change> {
  const before = new Set(old.dependencies(id))
  const after = new Set(now.dependencies(id))
  const changes: Array<Change> = []
  for (const target of after)
    if (!before.has(target))
      changes.push({
        change: 'dependency-added',
        declaration: id,
        target,
        edges: now.edgeKinds(id, target),
      })
  for (const target of before)
    if (!after.has(target)) changes.push({ change: 'dependency-removed', declaration: id, target })
  return changes
}

export function summarize(changes: ReadonlyArray<Change>): DiffSummary {
  const count = (kind: Change['change']) => changes.filter((change) => change.change === kind).length
  return {
    added: count('added'),
    removed: count('removed'),
    changed: count('signature') + count('kind') + count('moved'),
    dependenciesAdded: count('dependency-added'),
    dependenciesRemoved: count('dependency-removed'),
  }
}

export function summaryLine(summary: DiffSummary): string {
  const parts = [
    `${summary.added} added`,
    `${summary.removed} removed`,
    `${summary.changed} changed`,
    `${summary.dependenciesAdded + summary.dependenciesRemoved} dependency changes`,
  ]
  return parts.join(', ')
}

export const DIFF_MARKER = '<!-- ldx-diff -->'

/** A pull request comment: what changed in the domain, and nothing else. */
export function renderDiffMarkdown(
  changes: ReadonlyArray<Change>,
  before: DomainGraph,
  after: DomainGraph,
): string {
  const summary = summarize(changes)
  const lines = [DIFF_MARKER, `## Domain surface of ${after.projectName}`, '']
  const toolchain =
    before.leanVersion === after.leanVersion
      ? []
      : [`Lean ${before.leanVersion} → ${after.leanVersion}.`, '']
  if (changes.length === 0) {
    lines.push('No change to the domain surface.', '', ...toolchain)
    return lines.join('\n')
  }
  lines.push(`**${summaryLine(summary)}**`, '')

  const section = (title: string, body: ReadonlyArray<string>) => {
    if (body.length === 0) return
    lines.push(`### ${title}`, '', ...body, '')
  }

  section(
    `Added (${summary.added})`,
    changes
      .filter((change) => change.change === 'added')
      .map((change) => `- \`${change.kind} ${change.signature}\` in \`${change.module}\``),
  )
  section(
    `Removed (${summary.removed})`,
    changes
      .filter((change) => change.change === 'removed')
      .map((change) => `- \`${change.kind} ${change.signature}\` in \`${change.module}\``),
  )
  section(
    `Changed (${summary.changed})`,
    changes.flatMap((change) =>
      change.change === 'signature'
        ? [`- \`${change.declaration}\` signature`, `  - was \`${change.before}\``, `  - now \`${change.after}\``]
        : change.change === 'kind'
          ? [`- \`${change.declaration}\` is now a ${change.after}, was a ${change.before}`]
          : change.change === 'moved'
            ? [`- \`${change.declaration}\` moved from \`${change.before}\` to \`${change.after}\``]
            : [],
    ),
  )
  section(
    `Dependencies (${summary.dependenciesAdded + summary.dependenciesRemoved})`,
    changes.flatMap((change) =>
      change.change === 'dependency-added'
        ? [`- \`${change.declaration}\` now uses \`${change.target}\` (${change.edges.join(', ')})`]
        : change.change === 'dependency-removed'
          ? [`- \`${change.declaration}\` no longer uses \`${change.target}\``]
          : [],
    ),
  )

  lines.push(...toolchain)
  return lines.join('\n')
}
