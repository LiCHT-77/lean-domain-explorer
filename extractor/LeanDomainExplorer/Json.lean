import Lean
import LeanDomainExplorer.Graph

namespace LeanDomainExplorer

open Lean

private def str (s : String) : Json := Json.str s

private def opt (o : Option String) : Json :=
  match o with
  | some s => str s
  | none => Json.null

def Field.json (f : Field) : Json :=
  Json.mkObj [("name", str f.name), ("type", str f.type)]

def Constructor.json (c : Constructor) : Json :=
  Json.mkObj [
    ("name", str c.name),
    ("signature", str c.signature),
    ("arguments", Json.arr (c.arguments.map Field.json))
  ]

def SourceSpan.json (s : SourceSpan) : Json :=
  Json.mkObj [
    ("path", str s.path),
    ("lineStart", Json.num s.lineStart),
    ("lineEnd", Json.num s.lineEnd),
    ("text", str s.text)
  ]

def Node.json (n : Node) : Json :=
  Json.mkObj [
    ("id", str n.id),
    ("name", str n.name),
    ("kind", str n.kind.toString),
    ("namespace", str n.«namespace»),
    ("module", str n.module),
    ("signature", str n.signature),
    ("isInternal", Json.bool n.isInternal),
    ("isExternal", Json.bool n.isExternal),
    ("parent", opt n.parent),
    ("source", match n.source with | some s => s.json | none => Json.null),
    ("fields", Json.arr (n.fields.map Field.json)),
    ("constructors", Json.arr (n.constructors.map Constructor.json))
  ]

def Edge.json (e : Edge) : Json :=
  Json.mkObj [
    ("source", str e.source),
    ("target", str e.target),
    ("kind", str e.kind.toString)
  ]

def SourceFile.json (f : SourceFile) : Json :=
  Json.mkObj [("path", str f.path), ("digest", str f.digest)]

def Graph.json (g : Graph) : Json :=
  Json.mkObj [
    ("schemaVersion", Json.num g.schemaVersion),
    ("leanVersion", str g.leanVersion),
    ("projectName", str g.projectName),
    ("rootModule", str g.rootModule),
    ("modules", Json.arr (g.modules.map str)),
    ("sourceDigest", str g.sourceDigest),
    ("sourceFiles", Json.arr (g.sourceFiles.map SourceFile.json)),
    ("nodes", Json.arr (g.nodes.map Node.json)),
    ("edges", Json.arr (g.edges.map Edge.json))
  ]

def Graph.render (g : Graph) (pretty : Bool) : String :=
  if pretty then g.json.pretty else g.json.compress

end LeanDomainExplorer
