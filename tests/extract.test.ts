import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fixtureSource, loadGraph, repoRoot } from './graph'

const graph = loadGraph()
const node = (id: string) => {
  const found = graph.nodes.find((candidate) => candidate.id === id)
  if (found === undefined) throw new Error(`no node ${id}`)
  return found
}
const edgesFrom = (id: string, kind: string) =>
  graph.edges
    .filter((edge) => edge.source === id && edge.kind === kind)
    .map((edge) => edge.target)
    .sort()

describe('extracted graph', () => {
  it('records the snapshot it was extracted from', () => {
    expect(graph.schemaVersion).toBe(2)
    expect(graph.leanVersion).toBe(
      readFileSync(resolve(repoRoot, 'fixtures/lean-toolchain'), 'utf8').trim().split(':v')[1],
    )
    expect(graph.rootModule).toBe('Fixture')
    expect(graph.modules).toEqual([
      'Fixture',
      'Fixture.Core',
      'Fixture.Invariant',
      'Fixture.Inventory',
      'Fixture.Order',
      'Fixture.Payment',
    ])
    expect(graph.sourceFiles.map((file) => file.path)).toEqual([
      'Fixture.lean',
      'Fixture/Core.lean',
      'Fixture/Invariant.lean',
      'Fixture/Inventory.lean',
      'Fixture/Order.lean',
      'Fixture/Payment.lean',
    ])
  })

  it('keeps exactly the declarations the fixture writes', () => {
    const written = graph.nodes
      .filter((candidate) => !candidate.isInternal)
      .map((candidate) => `${candidate.kind} ${candidate.id}`)
      .sort()
    expect(written).toEqual([
      'axiom Fixture.stockLedgerIsConsistent',
      'definition Fixture.Order.pay',
      'definition Fixture.Order.totalUnits',
      'definition Fixture.Order.transition',
      'definition Fixture.OrderStatus.canTransition',
      'definition Fixture.Quantity.add',
      'definition Fixture.Quantity.sub',
      'definition Fixture.Stock.available',
      'definition Fixture.Stock.release',
      'definition Fixture.Stock.reserve',
      'definition Fixture.Stock.totalUnits',
      'inductive Fixture.OrderStatus',
      'predicate Fixture.Order.isCancellable',
      'predicate Fixture.Payment.isSettled',
      'predicate Fixture.Quantity.isPositive',
      'structure Fixture.Order',
      'structure Fixture.OrderLine',
      'structure Fixture.Payment',
      'structure Fixture.Quantity',
      'structure Fixture.Reservation',
      'structure Fixture.Stock',
      'theorem Fixture.available_le_total',
      'theorem Fixture.cancelled_is_terminal',
      'theorem Fixture.pay_preserves_lines',
      'theorem Fixture.release_preserves_on_hand',
      'theorem Fixture.reserve_preserves_on_hand',
      'theorem Fixture.transition_respects_rules',
      'type Fixture.OrderId',
      'type Fixture.SkuId',
    ])
  })

  it('calls a declaration that names a type a type, whatever command declared it', () => {
    expect(node('Fixture.OrderId').signature).toBe('Fixture.OrderId : Type')
    expect(node('Fixture.Quantity.isPositive').kind).toBe('predicate')
    expect(node('Fixture.Quantity.add').kind).toBe('definition')
  })

  it('reads the statement of an axiom as a statement, as it does for a theorem', () => {
    expect(edgesFrom('Fixture.stockLedgerIsConsistent', 'statement_dependency')).toContain(
      'Fixture.Stock',
    )
    expect(edgesFrom('Fixture.stockLedgerIsConsistent', 'type_dependency')).toEqual([])
  })

  it('reads the fields of a structure off its constructor', () => {
    expect(node('Fixture.Stock').fields).toEqual([
      { name: 'sku', type: 'Fixture.SkuId' },
      { name: 'onHand', type: 'Fixture.Quantity' },
      { name: 'reserved', type: 'Fixture.Quantity' },
    ])
    expect(edgesFrom('Fixture.Stock', 'field_type')).toEqual([
      'Fixture.Quantity',
      'Fixture.SkuId',
    ])
  })

  it('lists the constructors of an inductive type', () => {
    expect(node('Fixture.OrderStatus').constructors.map((entry) => entry.name)).toEqual([
      'Fixture.OrderStatus.draft',
      'Fixture.OrderStatus.placed',
      'Fixture.OrderStatus.paid',
      'Fixture.OrderStatus.allocated',
      'Fixture.OrderStatus.shipped',
      'Fixture.OrderStatus.cancelled',
    ])
  })

  it('separates the type signature from the definition body', () => {
    expect(edgesFrom('Fixture.Stock.reserve', 'type_dependency')).toEqual([
      'Fixture.Quantity',
      'Fixture.Stock',
    ])
    expect(edgesFrom('Fixture.Stock.reserve', 'value_dependency')).toContain(
      'Fixture.Stock.available',
    )
    expect(edgesFrom('Fixture.Stock.reserve', 'type_dependency')).not.toContain(
      'Fixture.Stock.available',
    )
  })

  it('separates the statement of a theorem from its proof', () => {
    expect(edgesFrom('Fixture.available_le_total', 'statement_dependency')).toEqual([
      'Fixture.Stock',
      'Fixture.Stock.available',
      'Fixture.Stock.totalUnits',
    ])
    expect(edgesFrom('Fixture.available_le_total', 'proof_dependency')).toContain(
      'Fixture.stockLedgerIsConsistent',
    )
    expect(edgesFrom('Fixture.available_le_total', 'statement_dependency')).not.toContain(
      'Fixture.stockLedgerIsConsistent',
    )
  })

  it('shows the source text that the declaration was read from', () => {
    const source = node('Fixture.Stock').source
    expect(source).not.toBeNull()
    const lines = fixtureSource(source!.path).slice(source!.lineStart - 1, source!.lineEnd)
    expect(source!.text).toBe(lines.join('\n'))
    expect(source!.text).toContain('structure Stock where')
  })

  it('keeps every declaration a generated one stands for', () => {
    expect(node('Fixture.Stock.mk').isInternal).toBe(true)
    expect(node('Fixture.Stock.mk').parent).toBe('Fixture.Stock')
    expect(node('Fixture.Stock.onHand').parent).toBe('Fixture.Stock')
  })

  it('points every parent at a declaration, and never in a circle', () => {
    const ids = new Set(graph.nodes.map((candidate) => candidate.id))
    for (const start of graph.nodes) {
      const walked = new Set([start.id])
      let current = start
      while (current.parent !== null) {
        expect(ids).toContain(current.parent)
        expect(walked).not.toContain(current.parent)
        walked.add(current.parent)
        current = node(current.parent)
      }
    }
  })

  it('produces the same bytes from the same sources', () => {
    const run = (output: string) =>
      execFileSync(
        'lake',
        ['exe', 'ldx', '--root', 'Fixture', '--pretty', '--output', output],
        { cwd: resolve(repoRoot, 'fixtures'), encoding: 'utf8' },
      )
    const first = resolve(repoRoot, '.generated/determinism-a.json')
    const second = resolve(repoRoot, '.generated/determinism-b.json')
    run(first)
    run(second)
    expect(readFileSync(second, 'utf8')).toBe(readFileSync(first, 'utf8'))
  }, 120_000)
})
