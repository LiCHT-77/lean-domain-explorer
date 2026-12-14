import { DECL_KINDS, EDGE_KINDS, type DeclKind, type DomainGraph, type EdgeKind } from './types'
import {
  LENS_NAMES,
  lensFilters,
  lensOf,
  openingOptions,
  type Direction,
  type LensName,
  type ViewOptions,
} from './view'

/** Everything the viewer shows, so that a link restores what the reader saw. */
export interface Exploration {
  options: ViewOptions
  selected: string | null
  /** Draw a box per module around the declarations it declares. */
  grouped: boolean
}

const DIRECTIONS: ReadonlyArray<Direction> = ['downstream', 'upstream', 'both']

export function initialExploration(graph: DomainGraph): Exploration {
  return { options: openingOptions(graph), selected: null, grouped: true }
}

function sameSet<T>(a: ReadonlySet<T>, b: ReadonlyArray<T>): boolean {
  return a.size === b.length && b.every((value) => a.has(value))
}

export function toQuery(exploration: Exploration, graph: DomainGraph): string {
  const { options } = exploration
  const base = openingOptions(graph)
  const query = new URLSearchParams()
  const set = (key: string, value: string | null) => {
    if (value !== null && value !== '') query.set(key, value)
  }

  set('focus', options.focus)
  set('sel', exploration.selected)
  if (options.depth !== base.depth) set('depth', options.depth === Infinity ? 'all' : String(options.depth))
  if (options.direction !== base.direction) set('dir', options.direction)
  if (!exploration.grouped) set('group', 'off')
  if (options.showExternal) set('external', 'on')

  const lens = lensOf(options)
  if (lens !== null) {
    if (lens !== 'domain') set('lens', lens)
  } else {
    if (options.showInternal) set('internal', 'on')
    if (!sameSet(options.kinds, DECL_KINDS)) set('kinds', [...options.kinds].join(','))
    if (!sameSet(options.edgeKinds, [...base.edgeKinds]))
      set('edges', [...options.edgeKinds].join(','))
  }

  if (!sameSet(options.namespaces, [...base.namespaces]))
    set('ns', [...options.namespaces].join(','))

  return query.toString()
}

function subset<T extends string>(raw: string | null, allowed: ReadonlyArray<T>): Set<T> | null {
  if (raw === null) return null
  const chosen = new Set(raw.split(',').filter((value): value is T => allowed.includes(value as T)))
  return chosen.size === 0 ? null : chosen
}

function known(raw: string | null, graph: DomainGraph): string | null {
  return raw !== null && graph.nodes.some((node) => node.id === raw) ? raw : null
}

/** Reads a link back into a view, keeping only what this graph can answer. */
export function fromQuery(search: string, graph: DomainGraph): Exploration {
  const query = new URLSearchParams(search)
  const base = initialExploration(graph)
  const depth = query.get('depth')
  const direction = query.get('dir')
  const lens = query.get('lens')
  const namespaces = subset(
    query.get('ns'),
    graph.nodes.map((node) => node.namespace),
  )
  const filters = lensFilters(
    LENS_NAMES.includes(lens as LensName) ? (lens as LensName) : 'domain',
  )

  return {
    selected: known(query.get('sel'), graph),
    grouped: query.get('group') !== 'off',
    options: {
      ...base.options,
      ...filters,
      focus: known(query.get('focus'), graph),
      depth:
        depth === 'all'
          ? Infinity
          : Number.isFinite(Number(depth)) && Number(depth) >= 1
            ? Math.min(Number(depth), 8)
            : base.options.depth,
      direction: DIRECTIONS.includes(direction as Direction)
        ? (direction as Direction)
        : base.options.direction,
      showInternal: query.get('internal') === 'on' || filters.showInternal,
      showExternal: query.get('external') === 'on',
      kinds: subset<DeclKind>(query.get('kinds'), DECL_KINDS) ?? filters.kinds,
      edgeKinds: subset<EdgeKind>(query.get('edges'), EDGE_KINDS) ?? filters.edgeKinds,
      namespaces: namespaces ?? base.options.namespaces,
    },
  }
}
