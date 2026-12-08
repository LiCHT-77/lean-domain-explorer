import Fixture.Core

namespace Fixture

/-- Lifecycle state of an order. -/
inductive OrderStatus where
  | draft
  | placed
  | paid
  | allocated
  | shipped
  | cancelled
  deriving Repr, DecidableEq

/-- One ordered sku with its quantity. -/
structure OrderLine where
  sku : SkuId
  quantity : Quantity
  deriving Repr

/-- An order with its lines and lifecycle state. -/
structure Order where
  id : OrderId
  lines : List OrderLine
  status : OrderStatus
  deriving Repr

def Order.totalUnits (o : Order) : Nat :=
  o.lines.foldl (fun acc l => acc + l.quantity.units) 0

/-- The only state transitions the domain allows. -/
def OrderStatus.canTransition : OrderStatus -> OrderStatus -> Bool
  | .draft, .placed => true
  | .placed, .paid => true
  | .paid, .allocated => true
  | .allocated, .shipped => true
  | .draft, .cancelled => true
  | .placed, .cancelled => true
  | .paid, .cancelled => true
  | _, _ => false

def Order.transition (o : Order) (next : OrderStatus) : Option Order :=
  if OrderStatus.canTransition o.status next then
    some { o with status := next }
  else
    none

def Order.isCancellable (o : Order) : Prop :=
  OrderStatus.canTransition o.status OrderStatus.cancelled = true

end Fixture
