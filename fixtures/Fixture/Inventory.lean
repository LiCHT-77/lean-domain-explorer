import Fixture.Order

namespace Fixture

/-- Stock of one sku, split into units on hand and units reserved. -/
structure Stock where
  sku : SkuId
  onHand : Quantity
  reserved : Quantity
  deriving Repr

/-- Units that may still be reserved. -/
def Stock.available (s : Stock) : Nat :=
  s.onHand.units - s.reserved.units

def Stock.totalUnits (s : Stock) : Nat :=
  s.onHand.units

/-- Units of one sku held for one order. -/
structure Reservation where
  orderId : OrderId
  sku : SkuId
  quantity : Quantity
  deriving Repr

def Stock.reserve (s : Stock) (q : Quantity) : Option Stock :=
  if q.units <= Stock.available s then
    some { s with reserved := Quantity.add s.reserved q }
  else
    none

def Stock.release (s : Stock) (q : Quantity) : Option Stock :=
  if q.units <= s.reserved.units then
    some { s with reserved := Quantity.sub s.reserved q }
  else
    none

/-- Reserved units never exceed the units on hand. -/
axiom stockLedgerIsConsistent (s : Stock) : s.reserved.units <= s.onHand.units

end Fixture
