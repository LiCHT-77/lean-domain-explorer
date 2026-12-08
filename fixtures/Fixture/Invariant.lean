import Fixture.Inventory
import Fixture.Payment

namespace Fixture

/-- Reserving units leaves the units on hand untouched. -/
theorem reserve_preserves_on_hand (s s' : Stock) (q : Quantity)
    (h : Stock.reserve s q = some s') : s'.onHand = s.onHand := by
  unfold Stock.reserve at h
  split at h
  · injection h with h
    subst h
    rfl
  · exact absurd h (by simp)

/-- Releasing units leaves the units on hand untouched. -/
theorem release_preserves_on_hand (s s' : Stock) (q : Quantity)
    (h : Stock.release s q = some s') : s'.onHand = s.onHand := by
  unfold Stock.release at h
  split at h
  · injection h with h
    subst h
    rfl
  · exact absurd h (by simp)

/-- Available units never exceed the total units. -/
theorem available_le_total (s : Stock) : Stock.available s <= Stock.totalUnits s := by
  have h := stockLedgerIsConsistent s
  unfold Stock.available Stock.totalUnits
  omega

/-- No transition leaves the cancelled state. -/
theorem cancelled_is_terminal (next : OrderStatus) :
    OrderStatus.canTransition OrderStatus.cancelled next = false := by
  cases next <;> rfl

/-- A transition only happens when the domain allows it. -/
theorem transition_respects_rules (o o' : Order) (next : OrderStatus)
    (h : Order.transition o next = some o') :
    OrderStatus.canTransition o.status next = true := by
  unfold Order.transition at h
  split at h
  · rename_i hc
    exact hc
  · exact absurd h (by simp)

/-- Paying an order never changes its lines. -/
theorem pay_preserves_lines (o o' : Order) (p : Payment)
    (h : Order.pay o p = some o') : o'.lines = o.lines := by
  unfold Order.pay Order.transition at h
  split at h
  · split at h
    · injection h with h
      subst h
      rfl
    · exact absurd h (by simp)
  · exact absurd h (by simp)

end Fixture
