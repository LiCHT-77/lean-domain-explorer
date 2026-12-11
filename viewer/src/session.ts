import { useEffect, useState } from 'react'

/** What the local `ldx dev` server can do for the viewer, if it is one. */
export interface Session {
  project: string
  /** An editor is configured, so a declaration can be opened at its line. */
  editor: boolean
  /** The server re-extracts on change and announces it. */
  live: boolean
}

export function useSession(): Session | null {
  const [session, setSession] = useState<Session | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch('/__ldx/info')
      .then((response) => (response.ok ? (response.json() as Promise<Session>) : null))
      .then((loaded) => {
        if (!cancelled) setSession(loaded)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  return session
}

export function openInEditor(path: string, line: number): Promise<boolean> {
  return fetch(`/__ldx/open?path=${encodeURIComponent(path)}&line=${String(line)}`)
    .then((response) => response.ok)
    .catch(() => false)
}

export function useGraphUpdates(enabled: boolean, onUpdate: () => void): void {
  useEffect(() => {
    if (!enabled) return
    const events = new EventSource('/__ldx/events')
    events.addEventListener('graph', onUpdate)
    return () => events.close()
  }, [enabled, onUpdate])
}
