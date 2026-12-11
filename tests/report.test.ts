import { describe, expect, it } from 'vitest'
import { renderReport, REPORT_BANNER } from '../core/report'
import { loadGraph, makeGraph } from './graph'

const graph = loadGraph()
const report = renderReport(graph)
const lines = report.split('\n')

describe('the committed report', () => {
  it('is the same bytes for the same graph', () => {
    expect(renderReport(graph)).toBe(report)
  })

  it('says who wrote it and how to rewrite it', () => {
    expect(lines[0]).toBe('# Domain surface: Fixture')
    expect(report).toContain(REPORT_BANNER)
    expect(report).toContain('ldx report --write')
    expect(report.endsWith('\n')).toBe(true)
  })

  it('counts the declarations a reader is meant to see, not the generated ones', () => {
    expect(report).toContain('29 declarations in 5 modules.')
    expect(report).not.toContain('Fixture.Order.mk')
    expect(report).not.toContain('_sizeOf_1')
  })

  it('groups declarations by module, in module order', () => {
    const headings = lines.filter((line) => line.startsWith('## '))
    expect(headings).toEqual([
      '## Fixture.Core',
      '## Fixture.Invariant',
      '## Fixture.Inventory',
      '## Fixture.Order',
      '## Fixture.Payment',
    ])
    expect([...headings].sort()).toEqual(headings)
  })

  it('writes each declaration as the Lean it is', () => {
    expect(report).toContain('structure Fixture.Order : Type')
    expect(report).toContain('abbrev Fixture.OrderId : Type')
    expect(report).toContain('def Fixture.Quantity.add (a b : Fixture.Quantity) : Fixture.Quantity')
    expect(report).toContain('axiom Fixture.stockLedgerIsConsistent')
  })

  it('shows the shape of a type and the constructors of an inductive', () => {
    expect(report).toContain('  lines : List Fixture.OrderLine')
    expect(report).toContain('  | Fixture.OrderStatus.cancelled : Fixture.OrderStatus')
  })

  it('carries one dependency per line, so one change is one line of diff', () => {
    expect(report).toContain('def Fixture.Order.pay (o : Fixture.Order) (p : Fixture.Payment) : Option Fixture.Order\n  -- uses Fixture.Order\n  -- uses Fixture.Order.transition\n  -- uses Fixture.OrderId\n  -- uses Fixture.OrderStatus\n  -- uses Fixture.Payment')
  })

  it('leaves out what changes without the domain changing', () => {
    expect(report).not.toContain(graph.leanVersion)
    expect(report).not.toContain(graph.sourceDigest)
    for (const file of graph.sourceFiles) expect(report).not.toContain(file.digest)
  })

  it('closes every code fence it opens', () => {
    expect(lines.filter((line) => line === '```lean').length).toBe(5)
    expect(lines.filter((line) => line === '```').length).toBe(5)
    expect(report).not.toContain('\n\n```\n')
  })

  it('says nothing about a project with nothing in it', () => {
    expect(renderReport(makeGraph([], []))).toBe(
      ['# Domain surface: Synthetic', '', REPORT_BANNER, '', '0 declarations in 0 modules.', ''].join('\n'),
    )
  })
})
