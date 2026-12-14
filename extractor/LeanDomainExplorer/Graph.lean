/-
Data shape of the extracted domain graph.
Portions adapted from LeanAtlas (MIT), https://github.com/NyxFoundation/lean-atlas
-/
import Lean

namespace LeanDomainExplorer

/-- Display classification of a declaration. One Lean declaration maps to exactly one. -/
inductive DeclKind where
  | struct
  | induct
  | defn
  | abbrev
  | typeAbbrev
  | predicate
  | thm
  | ax
  | ctor
  | recursor
  | opaqueDef
  | quot
  deriving Repr, BEq, Inhabited

def DeclKind.toString : DeclKind → String
  | .struct => "structure"
  | .induct => "inductive"
  | .defn => "definition"
  | .abbrev => "abbreviation"
  | .typeAbbrev => "type"
  | .predicate => "predicate"
  | .thm => "theorem"
  | .ax => "axiom"
  | .ctor => "constructor"
  | .recursor => "recursor"
  | .opaqueDef => "opaque"
  | .quot => "quotient"

/-- Where a dependency was found inside a declaration. -/
inductive Site where
  | type
  | value
  | field
  | ctorArg
  deriving Repr, BEq, Inhabited

/-- Kind of a dependency edge, as seen by a reader of the domain. -/
inductive EdgeKind where
  | typeDependency
  | valueDependency
  | statementDependency
  | proofDependency
  | fieldType
  | constructorDependency
  deriving Repr, BEq, Inhabited

def EdgeKind.toString : EdgeKind → String
  | .typeDependency => "type_dependency"
  | .valueDependency => "value_dependency"
  | .statementDependency => "statement_dependency"
  | .proofDependency => "proof_dependency"
  | .fieldType => "field_type"
  | .constructorDependency => "constructor_dependency"

/-- The declaration kind and the dependency site together decide the edge kind. -/
def edgeKindOf (kind : DeclKind) (site : Site) : EdgeKind :=
  match site, kind with
  | .type, .thm | .type, .ax => .statementDependency
  | .value, .thm => .proofDependency
  | .type, _ => .typeDependency
  | .value, _ => .valueDependency
  | .field, _ => .fieldType
  | .ctorArg, _ => .constructorDependency

/-- A named argument of a constructor; for a structure these are its fields. -/
structure Field where
  name : String
  type : String
  deriving Repr, Inhabited

structure Constructor where
  name : String
  signature : String
  arguments : Array Field
  deriving Repr, Inhabited

/-- The source text of a declaration, taken from the extracted snapshot. -/
structure SourceSpan where
  path : String
  lineStart : Nat
  lineEnd : Nat
  text : String
  deriving Repr, Inhabited

structure Node where
  id : String
  name : String
  kind : DeclKind
  «namespace» : String
  module : String
  signature : String
  /-- Lean generated this declaration for another one, or for its own use. -/
  isInternal : Bool
  /-- Outside the extracted project. -/
  isExternal : Bool
  /-- The declaration this one was generated for, when it is internal. -/
  parent : Option String
  source : Option SourceSpan
  fields : Array Field
  constructors : Array Constructor
  deriving Repr, Inhabited

structure Edge where
  source : String
  target : String
  kind : EdgeKind
  deriving Repr, BEq, Inhabited

/-- One source file of the extracted snapshot, with a hash of its contents. -/
structure SourceFile where
  path : String
  digest : String
  deriving Repr, Inhabited

structure Graph where
  schemaVersion : Nat
  leanVersion : String
  projectName : String
  rootModule : String
  modules : Array String
  sourceFiles : Array SourceFile
  sourceDigest : String
  nodes : Array Node
  edges : Array Edge
  deriving Inhabited

end LeanDomainExplorer
