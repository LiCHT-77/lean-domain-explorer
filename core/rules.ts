import type { DeclKind, DomainGraph, EdgeKind } from './types'
import { EDGE_KINDS } from './types'
import { declarationEdges, moduleEdges, surface, type Surface } from './surface'
import { compileTarget, describeTarget, TargetError, type Target } from './target'

export type Severity = 'error' | 'warn' | 'info'

export const SEVERITIES: ReadonlyArray<Severity> = ['error', 'warn', 'info']

interface Common {
  name: string
  severity?: Severity
  comment?: string
}

/**
 * What a project asserts about its own domain model. Four shapes cover the
 * questions worth failing a build over: a declaration that should not exist, a
 * dependency that crosses a boundary it must not, a cycle, and a declaration
 * nothing proves anything about.
 */
export type Rule =
  | (Common & { type: 'forbidden-declaration'; where: Target })
  | (Common & {
      type: 'forbidden-dependency'
      from: Target
      to: Target
      edges?: ReadonlyArray<EdgeKind>
      transitive?: boolean
    })
  | (Common & { type: 'forbidden-cycle'; scope?: 'declaration' | 'module' })
  | (Common & { type: 'required-dependent'; from: Target; to: Target; transitive?: boolean })

export const RULE_TYPES: ReadonlyArray<Rule['type']> = [
  'forbidden-declaration',
  'forbidden-dependency',
  'forbidden-cycle',
  'required-dependent',
]

export interface Finding {
  rule: string
  severity: Severity
  message: string
  declaration: string
  /** The hops that produced the finding: a dependency path or a cycle. */
  via: ReadonlyArray<string>
  source: { path: string; line: number } | null
  comment: string | null
}

export class RuleError extends Error {}

export function evaluate(graph: DomainGraph, rules: ReadonlyArray<Rule>): ReadonlyArray<Finding> {
  const shown = surface(graph)
  const findings: Array<Finding> = []
  for (const rule of rules) {
    switch (rule.type) {
      case 'forbidden-declaration':
        findings.push(...forbiddenDeclaration(shown, rule))
        break
      case 'forbidden-dependency':
        findings.push(...forbiddenDependency(shown, rule))
        break
      case 'forbidden-cycle':
        findings.push(...forbiddenCycle(shown, rule))
        break
      case 'required-dependent':
        findings.push(...requiredDependent(shown, rule))
        break
    }
  }
  return findings
}

function finding(
  rule: Rule,
  shown: Surface,
  declaration: string,
  message: string,
  via: ReadonlyArray<string> = [],
): Finding {
  const source = shown.index.get(declaration)?.source ?? null
  return {
    rule: rule.name,
    severity: rule.severity ?? 'error',
    message,
    declaration,
    via,
    source: source === null ? null : { path: source.path, line: source.lineStart },
    comment: rule.comment ?? null,
  }
}

/**
 * The only rule that can reach past the domain surface: the others read
 * dependencies, and a generated declaration has none of its own once the
 * standing-for chain has folded it into its parent.
 */
function forbiddenDeclaration(
  shown: Surface,
  rule: Rule & { type: 'forbidden-declaration' },
): ReadonlyArray<Finding> {
  const where = compileTarget(rule.where, `${rule.name}.where`)
  return shown.graph.nodes
    .filter((node) => where.matches(node))
    .map((node) => finding(rule, shown, node.id, `${node.kind} ${node.id} is forbidden`))
    .sort((a, b) => (a.declaration < b.declaration ? -1 : 1))
}

function forbiddenDependency(
  shown: Surface,
  rule: Rule & { type: 'forbidden-dependency' },
): ReadonlyArray<Finding> {
  const from = compileTarget(rule.from, `${rule.name}.from`)
  const to = compileTarget(rule.to, `${rule.name}.to`)
  const edges = rule.edges === undefined ? null : new Set(edgeKinds(rule.edges, `${rule.name}.edges`))
  const allowed = (source: string, target: string): boolean =>
    edges === null || shown.edgeKinds(source, target).some((kind) => edges.has(kind))

  const findings: Array<Finding> = []
  for (const node of shown.nodes) {
    if (!from.matches(node)) continue
    if (rule.transitive === true) {
      for (const path of reaches(shown, node.id, (id) => {
        const other = shown.index.get(id)
        return other !== undefined && to.matches(other)
      })) {
        findings.push(
          finding(rule, shown, node.id, `${node.id} must not depend on ${path[path.length - 1]}`, path),
        )
      }
      continue
    }
    for (const target of shown.dependencies(node.id)) {
      const other = shown.index.get(target)
      if (other === undefined || !to.matches(other) || !allowed(node.id, target)) continue
      findings.push(finding(rule, shown, node.id, `${node.id} must not depend on ${target}`, [node.id, target]))
    }
  }
  return findings
}

function requiredDependent(
  shown: Surface,
  rule: Rule & { type: 'required-dependent' },
): ReadonlyArray<Finding> {
  const from = compileTarget(rule.from, `${rule.name}.from`)
  const to = compileTarget(rule.to, `${rule.name}.to`)
  const findings: Array<Finding> = []
  for (const node of shown.nodes) {
    if (!from.matches(node)) continue
    const candidates =
      rule.transitive === true ? upstream(shown, node.id) : shown.dependents(node.id)
    const satisfied = candidates.some((id) => {
      const other = shown.index.get(id)
      return other !== undefined && to.matches(other)
    })
    if (!satisfied)
      findings.push(
        finding(rule, shown, node.id, `nothing matching ${describeTarget(rule.to)} refers to ${node.id}`),
      )
  }
  return findings
}

function forbiddenCycle(
  shown: Surface,
  rule: Rule & { type: 'forbidden-cycle' },
): ReadonlyArray<Finding> {
  const scope = rule.scope ?? 'module'
  const edges = scope === 'module' ? moduleEdges(shown) : declarationEdges(shown)
  const nodes =
    scope === 'module' ? shown.byModule.map(([module]) => module) : shown.nodes.map((node) => node.id)
  return stronglyConnected(edges, nodes)
    .map((members) => cycleThrough(edges, members))
    .filter((cycle): cycle is ReadonlyArray<string> => cycle !== null)
    .map((cycle) =>
      finding(rule, shown, cycle[0] as string, `${scope} cycle: ${cycle.join(' → ')}`, cycle),
    )
}

/** Every shortest dependency path from `start` to a declaration the predicate accepts. */
function reaches(
  shown: Surface,
  start: string,
  accepts: (id: string) => boolean,
): ReadonlyArray<ReadonlyArray<string>> {
  const previous = new Map<string, string>([[start, start]])
  const queue = [start]
  const found: Array<ReadonlyArray<string>> = []
  while (queue.length > 0) {
    const current = queue.shift() as string
    for (const next of shown.dependencies(current)) {
      if (previous.has(next)) continue
      previous.set(next, current)
      if (accepts(next)) found.push(trace(previous, start, next))
      else queue.push(next)
    }
  }
  return found
}

function trace(previous: ReadonlyMap<string, string>, start: string, end: string): ReadonlyArray<string> {
  const path = [end]
  let current = end
  while (current !== start) {
    current = previous.get(current) as string
    path.push(current)
  }
  return path.reverse()
}

function upstream(shown: Surface, start: string): ReadonlyArray<string> {
  const seen = new Set<string>()
  const queue = [start]
  while (queue.length > 0) {
    for (const next of shown.dependents(queue.shift() as string)) {
      if (seen.has(next)) continue
      seen.add(next)
      queue.push(next)
    }
  }
  return [...seen].sort()
}

/** Tarjan, iteratively: a recursive walk overflows on a real project's graph. */
export function stronglyConnected(
  edges: ReadonlyMap<string, ReadonlySet<string>>,
  nodes: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<string>> {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const onStack = new Set<string>()
  const stack: Array<string> = []
  const components: Array<ReadonlyArray<string>> = []
  let next = 0

  for (const root of nodes) {
    if (index.has(root)) continue
    const work: Array<{ id: string; children: ReadonlyArray<string>; at: number }> = [
      { id: root, children: neighbours(edges, root), at: 0 },
    ]
    index.set(root, next)
    low.set(root, next)
    next += 1
    stack.push(root)
    onStack.add(root)

    while (work.length > 0) {
      const frame = work[work.length - 1] as { id: string; children: ReadonlyArray<string>; at: number }
      if (frame.at < frame.children.length) {
        const child = frame.children[frame.at] as string
        frame.at += 1
        if (!index.has(child)) {
          index.set(child, next)
          low.set(child, next)
          next += 1
          stack.push(child)
          onStack.add(child)
          work.push({ id: child, children: neighbours(edges, child), at: 0 })
        } else if (onStack.has(child)) {
          low.set(frame.id, Math.min(low.get(frame.id) as number, index.get(child) as number))
        }
        continue
      }
      work.pop()
      const parent = work[work.length - 1]
      if (parent !== undefined)
        low.set(parent.id, Math.min(low.get(parent.id) as number, low.get(frame.id) as number))
      if (low.get(frame.id) === index.get(frame.id)) {
        const component: Array<string> = []
        for (;;) {
          const member = stack.pop() as string
          onStack.delete(member)
          component.push(member)
          if (member === frame.id) break
        }
        if (component.length > 1 || neighbours(edges, frame.id).includes(frame.id))
          components.push(component.sort())
      }
    }
  }
  return components.sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1))
}

/** The shortest cycle through the smallest member, so the message is stable. */
function cycleThrough(
  edges: ReadonlyMap<string, ReadonlySet<string>>,
  members: ReadonlyArray<string>,
): ReadonlyArray<string> | null {
  const inside = new Set(members)
  const start = members[0] as string
  const previous = new Map<string, string>([[start, start]])
  const queue = [start]
  while (queue.length > 0) {
    const current = queue.shift() as string
    for (const next of neighbours(edges, current)) {
      if (!inside.has(next)) continue
      if (next === start) return [...trace(previous, start, current), start]
      if (previous.has(next)) continue
      previous.set(next, current)
      queue.push(next)
    }
  }
  return null
}

function neighbours(
  edges: ReadonlyMap<string, ReadonlySet<string>>,
  id: string,
): ReadonlyArray<string> {
  return [...(edges.get(id) ?? [])].sort()
}

function edgeKinds(kinds: ReadonlyArray<string>, where: string): ReadonlyArray<EdgeKind> {
  for (const kind of kinds)
    if (!EDGE_KINDS.includes(kind as EdgeKind))
      throw new RuleError(`${where}: unknown dependency kind "${kind}"; expected one of ${EDGE_KINDS.join(', ')}`)
  return kinds as ReadonlyArray<EdgeKind>
}

export function parseRules(value: unknown, where: string): ReadonlyArray<Rule> {
  if (!Array.isArray(value)) throw new RuleError(`${where} must be an array of rules`)
  return value.map((entry, at) => parseRule(entry, `${where}[${at}]`))
}

function parseRule(value: unknown, where: string): Rule {
  const raw = object(value, where)
  const name = string(raw['name'], `${where}.name`)
  const type = string(raw['type'], `${where}.type`)
  if (!RULE_TYPES.includes(type as Rule['type']))
    throw new RuleError(`${where}.type: unknown rule type "${type}"; expected one of ${RULE_TYPES.join(', ')}`)
  const severity = raw['severity'] === undefined ? undefined : string(raw['severity'], `${where}.severity`)
  if (severity !== undefined && !SEVERITIES.includes(severity as Severity))
    throw new RuleError(`${where}.severity: expected one of ${SEVERITIES.join(', ')}`)
  const common: Common = {
    name,
    ...(severity === undefined ? {} : { severity: severity as Severity }),
    ...(raw['comment'] === undefined ? {} : { comment: string(raw['comment'], `${where}.comment`) }),
  }

  try {
    switch (type as Rule['type']) {
      case 'forbidden-declaration':
        return { ...common, type: 'forbidden-declaration', where: target(raw['where'], `${where}.where`) }
      case 'forbidden-dependency':
        return {
          ...common,
          type: 'forbidden-dependency',
          from: target(raw['from'], `${where}.from`),
          to: target(raw['to'], `${where}.to`),
          ...(raw['edges'] === undefined
            ? {}
            : { edges: edgeKinds(stringArray(raw['edges'], `${where}.edges`), `${where}.edges`) }),
          ...(raw['transitive'] === undefined
            ? {}
            : { transitive: boolean(raw['transitive'], `${where}.transitive`) }),
        }
      case 'forbidden-cycle': {
        const scope = raw['scope'] === undefined ? undefined : string(raw['scope'], `${where}.scope`)
        if (scope !== undefined && scope !== 'module' && scope !== 'declaration')
          throw new RuleError(`${where}.scope: expected "module" or "declaration"`)
        return { ...common, type: 'forbidden-cycle', ...(scope === undefined ? {} : { scope }) }
      }
      case 'required-dependent':
        return {
          ...common,
          type: 'required-dependent',
          from: target(raw['from'], `${where}.from`),
          to: target(raw['to'], `${where}.to`),
          ...(raw['transitive'] === undefined
            ? {}
            : { transitive: boolean(raw['transitive'], `${where}.transitive`) }),
        }
    }
  } catch (cause) {
    if (cause instanceof TargetError) throw new RuleError(cause.message)
    throw cause
  }
}

function target(value: unknown, where: string): Target {
  const raw = object(value, where)
  const spec: Target = {
    ...(raw['id'] === undefined ? {} : { id: string(raw['id'], `${where}.id`) }),
    ...(raw['module'] === undefined ? {} : { module: string(raw['module'], `${where}.module`) }),
    ...(raw['kind'] === undefined
      ? {}
      : { kind: stringArray(raw['kind'], `${where}.kind`) as ReadonlyArray<DeclKind> }),
    ...(raw['generated'] === undefined ? {} : { generated: boolean(raw['generated'], `${where}.generated`) }),
    ...(raw['external'] === undefined ? {} : { external: boolean(raw['external'], `${where}.external`) }),
  }
  compileTarget(spec, where)
  return spec
}

function object(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new RuleError(`${where} must be an object`)
  return value as Record<string, unknown>
}

function string(value: unknown, where: string): string {
  if (typeof value !== 'string') throw new RuleError(`${where} must be a string`)
  return value
}

function boolean(value: unknown, where: string): boolean {
  if (typeof value !== 'boolean') throw new RuleError(`${where} must be true or false`)
  return value
}

function stringArray(value: unknown, where: string): ReadonlyArray<string> {
  if (!Array.isArray(value)) throw new RuleError(`${where} must be an array of strings`)
  return value.map((entry, at) => string(entry, `${where}[${at}]`))
}
