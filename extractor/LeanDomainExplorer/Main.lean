import LeanDomainExplorer

open Lean System
open LeanDomainExplorer

structure Args where
  root : Option Name := none
  sourceRoot : FilePath := "."
  output : Option FilePath := none
  projectName : Option String := none
  includeExternal : Bool := false
  pretty : Bool := false
  compassFrom : Option String := none
  depth : Option Nat := none
  help : Bool := false

def helpMessage : String := "
Lean Domain Explorer extractor

Usage:
  lake exe ldx --root <RootModule> [options]

Options:
  --root NAME            Root module of the project to extract (required)
  --source-root PATH     Directory the module paths are relative to (default: .)
  --name NAME            Project name recorded in the output (default: root module)
  --output FILE, -o      Write the graph JSON here (default: stdout)
  --pretty               Pretty-print the JSON
  --include-external     Keep declarations outside the project as nodes
  --compass-from DECL    Print the proof-free dependency closure of DECL instead
  --depth N              Limit --compass-from to N hops
  --help, -h             Show this help
"

def stringToName (s : String) : Name :=
  s.splitOn "." |>.foldl (fun acc part => acc ++ Name.mkSimple part) Name.anonymous

partial def parseArgs : List String → Except String Args
  | [] => .ok {}
  | arg :: rest => do
    let withValue (k : String → Args → Args) : Except String Args :=
      match rest with
      | value :: rest' => (k value) <$> parseArgs rest'
      | [] => .error s!"missing value for {arg}"
    match arg with
    | "--help" | "-h" => return { ← parseArgs rest with help := true }
    | "--pretty" => return { ← parseArgs rest with pretty := true }
    | "--include-external" => return { ← parseArgs rest with includeExternal := true }
    | "--root" => withValue fun v a => { a with root := some (stringToName v) }
    | "--source-root" => withValue fun v a => { a with sourceRoot := v }
    | "--name" => withValue fun v a => { a with projectName := some v }
    | "--output" | "-o" => withValue fun v a => { a with output := some v }
    | "--compass-from" => withValue fun v a => { a with compassFrom := some v }
    | "--depth" => withValue fun v a => { a with depth := v.toNat? }
    | _ => .error s!"unknown argument: {arg}"

def reportCompass (g : Graph) (decl : String) (depth : Option Nat) : IO UInt32 := do
  if (g.nodes.find? (·.id == decl)).isNone then
    IO.eprintln s!"No declaration named '{decl}' in the extracted graph."
    return 1
  let full := reachable (adjacency g.edges fun _ => true) decl depth
  let meaningful := reachable (adjacency g.edges Edge.isMeaningful) decl depth
  IO.println s!"start: {decl}"
  IO.println s!"all edges: {full.size} nodes"
  IO.println s!"without proof bodies: {meaningful.size} nodes"
  for id in meaningful do
    IO.println s!"  {id}"
  return 0

unsafe def main (args : List String) : IO UInt32 := do
  match parseArgs args with
  | .error e =>
    IO.eprintln e
    IO.eprintln helpMessage
    return 1
  | .ok parsed =>
    if parsed.help then
      IO.println helpMessage
      return 0
    let some root := parsed.root
      | IO.eprintln "--root is required." *> IO.eprintln helpMessage *> return 1
    initSearchPath (← findSysroot)
    enableInitializersExecution
    let env ← try
        importModules #[{ module := root }] {} (trustLevel := 1024) (loadExts := true)
      catch e =>
        IO.eprintln s!"Could not load module '{root}': {e}"
        IO.eprintln s!"Build it first, for example with: lake build {root}"
        return 1
    let scope : Scope :=
      { rootModule := root, sourceRoot := parsed.sourceRoot,
        includeExternal := parsed.includeExternal }
    let graph ← extract scope (parsed.projectName.getD root.toString) env
    if let some decl := parsed.compassFrom then
      return ← reportCompass graph decl parsed.depth
    let output := graph.render parsed.pretty
    match parsed.output with
    | some path =>
      if let some parent := path.parent then
        IO.FS.createDirAll parent
      IO.FS.writeFile path output
      IO.eprintln s!"{graph.nodes.size} nodes, {graph.edges.size} edges -> {path}"
    | none => IO.println output
    return 0
