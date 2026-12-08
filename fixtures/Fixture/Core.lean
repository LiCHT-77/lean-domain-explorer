namespace Fixture

/-- Identifier of an order. -/
abbrev OrderId := Nat

/-- Identifier of a stock keeping unit. -/
abbrev SkuId := Nat

/-- A number of physical units. -/
structure Quantity where
  units : Nat
  deriving Repr, DecidableEq

def Quantity.add (a b : Quantity) : Quantity :=
  { units := a.units + b.units }

def Quantity.sub (a b : Quantity) : Quantity :=
  { units := a.units - b.units }

def Quantity.isPositive (q : Quantity) : Prop :=
  0 < q.units

end Fixture
