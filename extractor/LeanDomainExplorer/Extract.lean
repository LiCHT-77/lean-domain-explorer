/-
Extraction of the domain graph from a loaded Lean environment.
Portions adapted from LeanAtlas (MIT), https://github.com/NyxFoundation/lean-atlas
-/
import Lean
import LeanDomainExplorer.Graph

namespace LeanDomainExplorer

open Lean Meta

structure Scope where
  rootModule : Name
  sourceRoot : System.FilePath
  includeExternal : Bool
  deriving Inhabited

/-- The source files read at extraction time, keyed by their project-relative path. -/
structure Snapshot where
  lines : Std.HashMap String (Array String)
  files : Array SourceFile
  digest : String
  deriving Inhabited

def moduleRelPath (m : Name) : String :=
  "/".intercalate (m.components.map Lean.Name.toString) ++ ".lean"

def Scope.ownsModule (scope : Scope) (m : Name) : Bool :=
  scope.rootModule.isPrefixOf m

def readSnapshot (scope : Scope) (modules : Array Name) : IO Snapshot := do
  let mut lines : Std.HashMap String (Array String) := {}
  let mut files : Array SourceFile := #[]
  for m in modules do
    let rel := moduleRelPath m
    let path := scope.sourceRoot / rel
    if ← path.pathExists then
      let content ← IO.FS.readFile path
      lines := lines.insert rel (content.splitOn "\n").toArray
      files := files.push { path := rel, digest := toString (hash content) }
  let sorted := files.qsort (·.path < ·.path)
  let joined := String.join (sorted.toList.map fun f => s!"{f.path}:{f.digest}\n")
  return { lines, files := sorted, digest := toString (hash joined) }

def Snapshot.span? (snap : Snapshot) (rel : String) (lineStart lineEnd : Nat) : Option SourceSpan := do
  let ls ← snap.lines[rel]?
  if lineStart == 0 || lineStart > ls.size then none
  let stop := min lineEnd ls.size
  let text := "\n".intercalate (List.range (stop + 1 - lineStart) |>.map fun i => ls[lineStart - 1 + i]!)
  some { path := rel, lineStart, lineEnd := stop, text }

/-- The sort a declaration lands in: `Prop` states a proposition, any other sort names a type. -/
def resultSort (type : Expr) : MetaM (Option Level) :=
  forallTelescopeReducing type fun _ body =>
    return if body.isSort then some body.sortLevel! else none

def classify (ci : ConstantInfo) : MetaM DeclKind := do
  match ci with
  | .inductInfo _ => return if isStructure (← getEnv) ci.name then .struct else .induct
  | .defnInfo di =>
    match ← resultSort di.type with
    | some level => return if level.isZero then .predicate else .typeAbbrev
    | none => return if di.hints.isAbbrev then .abbrev else .defn
  | .thmInfo _ => return .thm
  | .axiomInfo _ => return .ax
  | .ctorInfo _ => return .ctor
  | .recInfo _ => return .recursor
  | .opaqueInfo _ => return .opaqueDef
  | .quotInfo _ => return .quot

/-- Where Lean records a declaration in the source. -/
structure Span where
  start : Lean.Position
  stop : Lean.Position
  selection : Lean.Position
  deriving Repr, Inhabited

def positionLe (a b : Lean.Position) : Bool :=
  a.line < b.line || (a.line == b.line && a.column <= b.column)

def positionEq (a b : Lean.Position) : Bool :=
  a.line == b.line && a.column == b.column

def Span.contains (outer inner : Span) : Bool :=
  positionLe outer.start inner.start && positionLe inner.stop outer.stop
    && !(positionEq outer.start inner.start && positionEq outer.stop inner.stop)

def Span.sameAs (a b : Span) : Bool :=
  positionEq a.start b.start && positionEq a.stop b.stop && positionEq a.selection b.selection

/-- Order declarations of one source range so that the one Lean generated the
    others for comes first. -/
def nameBefore (a b : Name) : Bool :=
  let ca := a.components.length
  let cb := b.components.length
  if ca != cb then ca < cb else a.toString < b.toString

/-- Where a declaration came from. Lean records a generated declaration inside,
    or identical to, the range of the declaration it was generated for. -/
structure Origin where
  isInternal : Bool
  parent : Option Name
  deriving Inhabited

def originOf (decls : Array (Name × Option Span)) (name : Name) (span : Option Span) : Origin :=
  Id.run do
    let some span := span | return { isInternal := true, parent := none }
    let mut innermost : Option (Name × Span) := none
    let mut representative : Option Name := none
    for (other, otherSpan) in decls do
      let some otherSpan := otherSpan | continue
      if other == name then continue
      if otherSpan.contains span then
        if innermost.all (fun (_, best) => best.contains otherSpan) then
          innermost := some (other, otherSpan)
      else if otherSpan.sameAs span && nameBefore other name then
        if representative.all (nameBefore other ·) then
          representative := some other
    match innermost with
    | some (parent, _) => return { isInternal := true, parent := some parent }
    | none =>
      match representative with
      | some parent => return { isInternal := true, parent := some parent }
      | none => return { isInternal := false, parent := none }

def spanOf? (n : Name) : MetaM (Option Span) := do
  match ← findDeclarationRanges? n with
  | some r =>
    return some { start := r.range.pos, stop := r.range.endPos, selection := r.selectionRange.pos }
  | none => return none

/-- Named arguments of a constructor, after its inductive parameters, with the
    constants their types refer to. -/
def ctorArguments (ctorName : Name) : MetaM (Array Field × NameSet) := do
  let some (.ctorInfo cv) := (← getEnv).find? ctorName | return (#[], {})
  forallTelescopeReducing cv.type fun args _ => do
    let mut fields : Array Field := #[]
    let mut used : NameSet := {}
    for i in [cv.numParams:args.size] do
      if h : i < args.size then
        let decl ← args[i].fvarId!.getDecl
        let type ← instantiateMVars decl.type
        fields := fields.push { name := decl.userName.toString, type := (← ppExpr type).pretty }
        for c in type.getUsedConstantsAsSet do
          used := used.insert c
    return (fields, used)

def signatureOf (n : Name) : MetaM String := do
  try
    return (← PrettyPrinter.ppSignature n).fmt.pretty
  catch _ =>
    let some ci := (← getEnv).find? n | return ""
    return s!"{n} : {(← ppExpr ci.type).pretty}"

/-- The dependencies of one declaration, grouped by where they were found. -/
structure SiteDeps where
  type : NameSet := {}
  value : NameSet := {}
  field : NameSet := {}
  ctorArg : NameSet := {}

def siteDepsOf (ci : ConstantInfo) (kind : DeclKind) : MetaM SiteDeps := do
  let value : NameSet := match ci with
    | .thmInfo ti => ti.value.getUsedConstantsAsSet
    | .defnInfo di => di.value.getUsedConstantsAsSet
    | .opaqueInfo oi => oi.value.getUsedConstantsAsSet
    | _ => {}
  let mut deps : SiteDeps := { type := ci.type.getUsedConstantsAsSet, value }
  if let .inductInfo iv := ci then
    for c in iv.ctors do
      let (_, used) ← ctorArguments c
      for c in used do
        if kind == .struct then
          deps := { deps with field := deps.field.insert c }
        else
          deps := { deps with ctorArg := deps.ctorArg.insert c }
  return deps

def nodeOf (snap : Snapshot) (module : Name) (ci : ConstantInfo) (span : Option Span)
    (origin : Origin) (isExternal : Bool) : MetaM Node := do
  let n := ci.name
  let kind ← classify ci
  let source := do
    let span ← span
    guard !isExternal
    snap.span? (moduleRelPath module) span.start.line span.stop.line
  let (fields, constructors) ← match ci with
    | .inductInfo iv => do
      let mut ctors : Array Constructor := #[]
      for c in iv.ctors do
        let (args, _) ← ctorArguments c
        ctors := ctors.push { name := c.toString, signature := ← signatureOf c, arguments := args }
      let fields := if kind == .struct then (ctors[0]?.map (·.arguments)).getD #[] else #[]
      pure (fields, ctors)
    | _ => pure (#[], #[])
  return {
    id := n.toString
    name := (n.components.getLast?.map Lean.Name.toString).getD n.toString
    kind := kind
    «namespace» := n.getPrefix.toString
    module := module.toString
    signature := ← signatureOf n
    isInternal := origin.isInternal || kind == .ctor || kind == .recursor
    isExternal := isExternal
    parent := origin.parent.map Lean.Name.toString
    source := source
    fields := fields
    constructors := constructors
  }

/-- Project constants, paired with the module that declares them. -/
def projectConstants (scope : Scope) (env : Environment) : Array (Name × Name) := Id.run do
  let names := env.header.moduleNames
  let datas := env.header.moduleData
  let mut result : Array (Name × Name) := #[]
  for i in [0:names.size] do
    if h : i < names.size ∧ i < datas.size then
      let m := names[i]
      if scope.ownsModule m then
        for c in datas[i].constNames do
          result := result.push (c, m)
  return result

def projectModules (scope : Scope) (env : Environment) : Array Name :=
  (env.header.moduleNames.filter scope.ownsModule).qsort Name.lt

def buildGraph (scope : Scope) (projectName : String) (snap : Snapshot) : MetaM Graph := do
  let env ← getEnv
  let consts := projectConstants scope env
  let owned : Std.HashSet Name := consts.foldl (fun s (c, _) => s.insert c) {}

  let mut spans : Std.HashMap Name (Option Span) := {}
  let mut perModule : Std.HashMap Name (Array (Name × Option Span)) := {}
  for (c, m) in consts do
    let span ← spanOf? c
    spans := spans.insert c span
    perModule := perModule.insert m ((perModule.getD m #[]).push (c, span))

  let mut nodes : Array Node := #[]
  let mut edgeKeys : Std.HashSet String := {}
  let mut edges : Array Edge := #[]
  let mut external : Std.HashSet Name := {}

  for (c, m) in consts do
    let some ci := env.find? c | continue
    let kind ← classify ci
    let span := spans.getD c none
    let origin := originOf (perModule.getD m #[]) c span
    nodes := nodes.push (← nodeOf snap m ci span origin false)
    let deps ← siteDepsOf ci kind
    for (site, set) in [(Site.type, deps.type), (Site.value, deps.value),
                        (Site.field, deps.field), (Site.ctorArg, deps.ctorArg)] do
      for target in set do
        if target == c then continue
        if !owned.contains target then
          if !scope.includeExternal || (env.find? target).isNone then continue
          external := external.insert target
        let edge : Edge := { source := c.toString, target := target.toString,
                             kind := edgeKindOf kind site }
        let key := s!"{edge.source}|{edge.kind.toString}|{edge.target}"
        if !edgeKeys.contains key then
          edgeKeys := edgeKeys.insert key
          edges := edges.push edge

  for c in external.toList.toArray.qsort (·.toString < ·.toString) do
    let some ci := env.find? c | continue
    let m := match env.getModuleIdxFor? c with
      | some idx => env.header.moduleNames[idx.toNat]!
      | none => Name.anonymous
    nodes := nodes.push (← nodeOf snap m ci none { isInternal := false, parent := none } true)

  return {
    schemaVersion := 2
    leanVersion := Lean.versionString
    projectName := projectName
    rootModule := scope.rootModule.toString
    modules := (projectModules scope env).map Lean.Name.toString
    sourceFiles := snap.files
    sourceDigest := snap.digest
    nodes := nodes.qsort (·.id < ·.id)
    edges := edges.qsort fun a b =>
      if a.source != b.source then a.source < b.source
      else if a.kind.toString != b.kind.toString then a.kind.toString < b.kind.toString
      else a.target < b.target
  }

def extract (scope : Scope) (projectName : String) (env : Environment) : IO Graph := do
  let snap ← readSnapshot scope (projectModules scope env)
  let ctx : Core.Context :=
    { fileName := "<ldx>", fileMap := default, options := {}, maxHeartbeats := 0 }
  let (graph, _) ← (buildGraph scope projectName snap).run'.toIO ctx { env }
  return graph

end LeanDomainExplorer
