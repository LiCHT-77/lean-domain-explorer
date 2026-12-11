import type { DeclKind, EdgeKind } from './types'

/** What a declaration is for, which is what the colours separate. */
export type Tone = 'type' | 'value' | 'proof' | 'rule' | 'generated'

export const TONE: Record<DeclKind, Tone> = {
  structure: 'type',
  inductive: 'type',
  definition: 'value',
  abbreviation: 'value',
  opaque: 'value',
  predicate: 'rule',
  theorem: 'proof',
  axiom: 'proof',
  constructor: 'generated',
  recursor: 'generated',
  quotient: 'generated',
}

export const TONE_LABELS: Record<Tone, string> = {
  type: 'types',
  value: 'definitions',
  rule: 'predicates',
  proof: 'theorems',
  generated: 'generated',
}

/** How Lean itself spells each kind, so a report reads as Lean source. */
export const LEAN_KEYWORD: Record<DeclKind, string> = {
  structure: 'structure',
  inductive: 'inductive',
  definition: 'def',
  abbreviation: 'abbrev',
  predicate: 'def',
  theorem: 'theorem',
  axiom: 'axiom',
  constructor: 'constructor',
  recursor: 'recursor',
  opaque: 'opaque',
  quotient: 'quotient',
}

export const EDGE_TONE: Record<EdgeKind, Tone> = {
  type_dependency: 'type',
  field_type: 'type',
  constructor_dependency: 'type',
  value_dependency: 'value',
  statement_dependency: 'proof',
  proof_dependency: 'proof',
}

/** Short names, because a node label has no room for `constructor_dependency`. */
export const EDGE_LABELS: Record<EdgeKind, string> = {
  type_dependency: 'type',
  value_dependency: 'value',
  statement_dependency: 'statement',
  proof_dependency: 'proof',
  field_type: 'field',
  constructor_dependency: 'constructor',
}

export function edgeSummary(kinds: ReadonlyArray<EdgeKind>): string {
  return kinds.map((kind) => EDGE_LABELS[kind]).join(' · ')
}
