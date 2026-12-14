export type DeclKind =
  | 'structure'
  | 'inductive'
  | 'definition'
  | 'abbreviation'
  | 'type'
  | 'predicate'
  | 'theorem'
  | 'axiom'
  | 'constructor'
  | 'recursor'
  | 'opaque'
  | 'quotient'

export type EdgeKind =
  | 'type_dependency'
  | 'value_dependency'
  | 'statement_dependency'
  | 'proof_dependency'
  | 'field_type'
  | 'constructor_dependency'

export const DECL_KINDS: ReadonlyArray<DeclKind> = [
  'structure',
  'inductive',
  'definition',
  'abbreviation',
  'type',
  'predicate',
  'theorem',
  'axiom',
  'constructor',
  'recursor',
  'opaque',
  'quotient',
]

export const EDGE_KINDS: ReadonlyArray<EdgeKind> = [
  'type_dependency',
  'value_dependency',
  'statement_dependency',
  'proof_dependency',
  'field_type',
  'constructor_dependency',
]

/** Edges a reader needs to understand the domain: everything but the proof body. */
export const DOMAIN_EDGE_KINDS: ReadonlyArray<EdgeKind> = EDGE_KINDS.filter(
  (kind) => kind !== 'proof_dependency',
)

export interface Field {
  name: string
  type: string
}

export interface Constructor {
  name: string
  signature: string
  arguments: ReadonlyArray<Field>
}

export interface SourceSpan {
  path: string
  lineStart: number
  lineEnd: number
  text: string
}

export interface DeclNode {
  id: string
  name: string
  kind: DeclKind
  namespace: string
  module: string
  signature: string
  isInternal: boolean
  isExternal: boolean
  parent: string | null
  source: SourceSpan | null
  fields: ReadonlyArray<Field>
  constructors: ReadonlyArray<Constructor>
}

export interface DepEdge {
  source: string
  target: string
  kind: EdgeKind
}

export interface SourceFile {
  path: string
  digest: string
}

export interface DomainGraph {
  schemaVersion: number
  leanVersion: string
  projectName: string
  rootModule: string
  modules: ReadonlyArray<string>
  sourceDigest: string
  sourceFiles: ReadonlyArray<SourceFile>
  nodes: ReadonlyArray<DeclNode>
  edges: ReadonlyArray<DepEdge>
}
