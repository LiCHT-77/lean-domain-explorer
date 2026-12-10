import Fixture.Order

namespace Fixture

/-- A payment made against an order. -/
structure Payment where
  orderId : OrderId
  amount : Nat
  deriving Repr

def Payment.isSettled (p : Payment) : Prop :=
  0 < p.amount

def Order.pay (o : Order) (p : Payment) : Option Order :=
  if p.orderId = o.id then Order.transition o OrderStatus.paid else none

end Fixture
