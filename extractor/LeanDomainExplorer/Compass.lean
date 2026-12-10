/-
Traversal of the extracted graph that drops the dependencies which exist only
inside a proof body.
Portions adapted from LeanAtlas (MIT), https://github.com/NyxFoundation/lean-atlas
-/
import LeanDomainExplorer.Graph

namespace LeanDomainExplorer

/-- Edges a reader needs to understand a declaration: everything but the proof body. -/
def Edge.isMeaningful (e : Edge) : Bool :=
  e.kind != .proofDependency

def adjacency (edges : Array Edge) (keep : Edge → Bool) : Std.HashMap String (Array String) :=
  edges.foldl
    (fun adj e =>
      if keep e then adj.insert e.source ((adj.getD e.source #[]).push e.target) else adj)
    {}

def reachable (adj : Std.HashMap String (Array String)) (start : String) (depth : Option Nat) :
    Array String := Id.run do
  let mut seen : Std.HashSet String := {}
  let mut frontier : Array String := #[start]
  let mut hops := 0
  seen := seen.insert start
  while !frontier.isEmpty && depth.all (hops < ·) do
    let mut next : Array String := #[]
    for node in frontier do
      for target in adj.getD node #[] do
        if !seen.contains target then
          seen := seen.insert target
          next := next.push target
    frontier := next
    hops := hops + 1
  return seen.toArray.qsort (· < ·)

end LeanDomainExplorer
