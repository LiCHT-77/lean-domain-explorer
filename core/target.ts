import { DECL_KINDS, type DeclKind, type DeclNode } from './types'

/**
 * Which declarations a rule, a query or an export is about. Every field that is
 * set has to match. `id` and `module` are unanchored regular expressions.
 */
export interface Target {
  id?: string
  module?: string
  kind?: ReadonlyArray<DeclKind>
  /** Include the declarations Lean generated. */
  generated?: boolean
  /** Include declarations from outside the project. */
  external?: boolean
}

export interface CompiledTarget {
  matches: (node: DeclNode) => boolean
}

export function compileTarget(spec: Target, where: string): CompiledTarget {
  const id = spec.id === undefined ? null : regexp(spec.id, `${where}.id`)
  const module = spec.module === undefined ? null : regexp(spec.module, `${where}.module`)
  const kinds = spec.kind === undefined ? null : new Set(declKinds(spec.kind, `${where}.kind`))
  return {
    matches: (node) =>
      (spec.generated === true || !node.isInternal) &&
      (spec.external === true || !node.isExternal) &&
      (id === null || id.test(node.id)) &&
      (module === null || module.test(node.module)) &&
      (kinds === null || kinds.has(node.kind)),
  }
}

export function describeTarget(spec: Target): string {
  const parts: Array<string> = []
  if (spec.kind !== undefined) parts.push(spec.kind.join('|'))
  if (spec.id !== undefined) parts.push(`id~/${spec.id}/`)
  if (spec.module !== undefined) parts.push(`module~/${spec.module}/`)
  if (spec.generated === true) parts.push('generated')
  if (spec.external === true) parts.push('external')
  return parts.length === 0 ? 'any declaration' : parts.join(' ')
}

export class TargetError extends Error {}

function regexp(pattern: string, where: string): RegExp {
  try {
    return new RegExp(pattern)
  } catch (cause) {
    throw new TargetError(`${where}: ${String(cause instanceof Error ? cause.message : cause)}`)
  }
}

function declKinds(kinds: ReadonlyArray<string>, where: string): ReadonlyArray<DeclKind> {
  for (const kind of kinds) {
    if (!DECL_KINDS.includes(kind as DeclKind))
      throw new TargetError(
        `${where}: unknown declaration kind "${kind}"; expected one of ${DECL_KINDS.join(', ')}`,
      )
  }
  return kinds as ReadonlyArray<DeclKind>
}
