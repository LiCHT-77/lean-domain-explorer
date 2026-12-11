import { describe, expect, it } from 'vitest'
import { evaluate, parseRules, RuleError, stronglyConnected, type Rule } from '../core/rules'
import { loadGraph, makeGraph } from './graph'

const graph = loadGraph()
const names = (rule: Rule, on = graph) => evaluate(on, [rule]).map((finding) => finding.declaration)

describe('forbidden-declaration', () => {
  it('names the declarations a target matches, and nothing else', () => {
    expect(names({ name: 'r', type: 'forbidden-declaration', where: { kind: ['axiom'] } })).toEqual([
      'Fixture.stockLedgerIsConsistent',
    ])
    expect(
      names({ name: 'r', type: 'forbidden-declaration', where: { id: 'Quantity\\.(add|sub)$' } }),
    ).toEqual(['Fixture.Quantity.add', 'Fixture.Quantity.sub'])
    expect(names({ name: 'r', type: 'forbidden-declaration', where: { module: '^Nothing$' } })).toEqual([])
  })

  it('leaves the declarations Lean generated alone unless asked for them', () => {
    const where = { id: '^Fixture\\.Order\\.mk$' }
    expect(names({ name: 'r', type: 'forbidden-declaration', where })).toEqual([])
    expect(
      names({ name: 'r', type: 'forbidden-declaration', where: { ...where, generated: true } }),
    ).toEqual(['Fixture.Order.mk'])
  })

  it('carries the severity, the comment and the Lean line', () => {
    const [finding] = evaluate(graph, [
      {
        name: 'no-axioms',
        type: 'forbidden-declaration',
        severity: 'warn',
        comment: 'why not',
        where: { kind: ['axiom'] },
      },
    ])
    expect(finding).toMatchObject({
      rule: 'no-axioms',
      severity: 'warn',
      comment: 'why not',
      message: 'axiom Fixture.stockLedgerIsConsistent is forbidden',
      source: { path: 'Fixture/Inventory.lean', line: 38 },
    })
  })
})

describe('forbidden-dependency', () => {
  it('reports a direct dependency that crosses the boundary', () => {
    const findings = evaluate(graph, [
      {
        name: 'order-stays-out-of-payment',
        type: 'forbidden-dependency',
        from: { id: '^Fixture\\.Order\\.pay$' },
        to: { id: '^Fixture\\.Payment$' },
      },
    ])
    expect(findings.map((finding) => [finding.declaration, finding.via])).toEqual([
      ['Fixture.Order.pay', ['Fixture.Order.pay', 'Fixture.Payment']],
    ])
  })

  it('says nothing when the two never meet', () => {
    expect(
      names({
        name: 'r',
        type: 'forbidden-dependency',
        from: { module: '^Fixture\\.Payment$' },
        to: { module: '^Fixture\\.Inventory$' },
      }),
    ).toEqual([])
  })

  it('only counts the dependency kinds the rule asks about', () => {
    const rule = {
      name: 'r',
      type: 'forbidden-dependency',
      from: { id: '^Fixture\\.pay_preserves_lines$' },
      to: { id: '^Fixture\\.Order$' },
    } as const
    expect(names({ ...rule, edges: ['statement_dependency'] })).toEqual(['Fixture.pay_preserves_lines'])
    expect(names({ ...rule, edges: ['field_type'] })).toEqual([])
  })

  it('follows the whole chain when asked, and reports the path it took', () => {
    const direct = {
      name: 'r',
      type: 'forbidden-dependency',
      from: { id: '^Fixture\\.Order$' },
      to: { id: '^Fixture\\.Quantity$' },
    } as const
    expect(names(direct)).toEqual([])
    const [finding] = evaluate(graph, [{ ...direct, transitive: true }])
    expect(finding?.via).toEqual(['Fixture.Order', 'Fixture.OrderLine', 'Fixture.Quantity'])
  })
})

describe('required-dependent', () => {
  it('names a type no theorem mentions', () => {
    expect(
      names({
        name: 'r',
        type: 'required-dependent',
        from: { kind: ['structure'] },
        to: { kind: ['theorem'] },
        transitive: true,
      }),
    ).toEqual(['Fixture.Reservation'])
  })

  it('counts only a direct dependent when transitive is off', () => {
    const chain = makeGraph(
      [
        { id: 'T', kind: 'structure' },
        { id: 'wrapper' },
        { id: 'law', kind: 'theorem' },
      ],
      [
        { source: 'wrapper', target: 'T' },
        { source: 'law', target: 'wrapper' },
      ],
    )
    const rule = {
      name: 'r',
      type: 'required-dependent',
      from: { kind: ['structure'] },
      to: { kind: ['theorem'] },
    } as const
    expect(names(rule, chain)).toEqual(['T'])
    expect(names({ ...rule, transitive: true }, chain)).toEqual([])
  })
})

describe('forbidden-cycle', () => {
  const cyclic = makeGraph(
    [
      { id: 'A', module: 'Alpha' },
      { id: 'B', module: 'Beta' },
      { id: 'C', module: 'Gamma' },
      { id: 'D', module: 'Alpha' },
    ],
    [
      { source: 'A', target: 'B' },
      { source: 'B', target: 'C' },
      { source: 'C', target: 'A' },
      { source: 'D', target: 'D' },
    ],
  )

  it('reports the shortest cycle through the smallest member, once', () => {
    const findings = evaluate(cyclic, [{ name: 'r', type: 'forbidden-cycle', scope: 'declaration' }])
    expect(findings.map((finding) => finding.message)).toEqual(['declaration cycle: A → B → C → A'])
  })

  it('reports cycles between modules by default', () => {
    const findings = evaluate(cyclic, [{ name: 'r', type: 'forbidden-cycle' }])
    expect(findings.map((finding) => finding.message)).toEqual([
      'module cycle: Alpha → Beta → Gamma → Alpha',
    ])
  })

  it('finds none in a graph that has none', () => {
    expect(evaluate(graph, [{ name: 'r', type: 'forbidden-cycle' }])).toEqual([])
    expect(evaluate(graph, [{ name: 'r', type: 'forbidden-cycle', scope: 'declaration' }])).toEqual([])
  })

  it('does not see a self dependency, which the view folds away', () => {
    const findings = evaluate(makeGraph([{ id: 'A' }], [{ source: 'A', target: 'A' }]), [
      { name: 'r', type: 'forbidden-cycle', scope: 'declaration' },
    ])
    expect(findings).toEqual([])
  })
})

describe('stronglyConnected', () => {
  it('counts a self loop as a component', () => {
    expect(stronglyConnected(new Map([['A', new Set(['A'])]]), ['A'])).toEqual([['A']])
    expect(stronglyConnected(new Map([['A', new Set<string>()]]), ['A'])).toEqual([])
  })

  it('does not overflow the stack on a long chain', () => {
    const ids = Array.from({ length: 20_000 }, (_, at) => `n${at}`)
    const edges = new Map(ids.map((id, at) => [id, new Set(at + 1 < ids.length ? [`n${at + 1}`] : [])]))
    edges.set('n19999', new Set(['n0']))
    expect(stronglyConnected(edges, ids)[0]?.length).toBe(20_000)
  })
})

describe('parseRules', () => {
  it('accepts every rule type', () => {
    const parsed = parseRules(
      [
        { name: 'a', type: 'forbidden-declaration', where: { kind: ['axiom'] } },
        { name: 'b', type: 'forbidden-dependency', from: {}, to: {}, edges: ['field_type'], transitive: true },
        { name: 'c', type: 'forbidden-cycle', scope: 'declaration' },
        { name: 'd', type: 'required-dependent', from: {}, to: {}, severity: 'info', comment: 'x' },
      ],
      'rules',
    )
    expect(parsed.map((rule) => rule.type)).toEqual([
      'forbidden-declaration',
      'forbidden-dependency',
      'forbidden-cycle',
      'required-dependent',
    ])
  })

  it('says where the configuration is wrong', () => {
    const failures: ReadonlyArray<[unknown, string]> = [
      [{}, 'rules must be an array of rules'],
      [[{ type: 'forbidden-cycle' }], 'rules[0].name must be a string'],
      [[{ name: 'a', type: 'nope' }], 'rules[0].type: unknown rule type "nope"'],
      [[{ name: 'a', type: 'forbidden-cycle', severity: 'loud' }], 'rules[0].severity: expected one of'],
      [[{ name: 'a', type: 'forbidden-cycle', scope: 'file' }], 'rules[0].scope: expected "module"'],
      [[{ name: 'a', type: 'forbidden-declaration', where: { kind: ['struct'] } }], 'unknown declaration kind "struct"'],
      [[{ name: 'a', type: 'forbidden-declaration', where: { id: '(' } }], 'rules[0].where.id:'],
      [[{ name: 'a', type: 'forbidden-dependency', from: {}, to: {}, edges: ['nope'] }], 'unknown dependency kind "nope"'],
      [[{ name: 'a', type: 'forbidden-dependency', from: {}, to: {}, transitive: 'yes' }], 'transitive must be true or false'],
      [[{ name: 'a', type: 'required-dependent', from: {} }], 'rules[0].to must be an object'],
    ]
    for (const [value, message] of failures) {
      expect(() => parseRules(value, 'rules'), JSON.stringify(value)).toThrow(RuleError)
      expect(() => parseRules(value, 'rules'), JSON.stringify(value)).toThrow(message)
    }
  })
})
