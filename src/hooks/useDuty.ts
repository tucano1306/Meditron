'use client'

import { useCallback, useEffect, useState } from 'react'
import type { DutyChange, DutyState } from '@/lib/duty'

// Estado on duty / off duty del chofer (guardado en el servidor, el mismo en
// Por Hora y Por Pago y en cualquier teléfono).

export function useDuty(enabled: boolean) {
  /** undefined: todavía no se sabe */
  const [since, setSince] = useState<string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    fetch('/api/duty')
      .then(res => res.json())
      .then(json => { if (!cancelled && json.success) setSince((json.data as DutyState).onDutySince) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [enabled])

  /** Cambia al otro estado; devuelve el cambio (o null si falló) */
  const toggle = useCallback(async (): Promise<DutyChange | null> => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/duty', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ onDuty: !since }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'No se pudo cambiar tu estado')
      const change = json.data as DutyChange
      setSince(change.onDutySince)
      return change
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión')
      return null
    } finally {
      setBusy(false)
    }
  }, [since])

  return { since, busy, error, toggle }
}
