'use client'

import { useCallback, useEffect, useState } from 'react'
import type { DutyAction, DutyChange, DutyState } from '@/lib/duty'

// Estado on duty / off duty / en pausa del chofer (guardado en el servidor, el
// mismo en Por Hora y Por Pago y en cualquier teléfono).

export function useDuty(enabled: boolean) {
  /** undefined: todavía no se sabe */
  const [state, setState] = useState<DutyState | undefined>(undefined)
  /** La acción que se está guardando */
  const [busy, setBusy] = useState<DutyAction | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    fetch('/api/duty')
      .then(res => res.json())
      .then(json => { if (!cancelled && json.success) setState(json.data as DutyState) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [enabled])

  /** Guarda la acción; devuelve el cambio (o null si falló) */
  const act = useCallback(async (action: DutyAction): Promise<DutyChange | null> => {
    setBusy(action)
    setError(null)
    try {
      const res = await fetch('/api/duty', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'No se pudo cambiar tu estado')
      const change = json.data as DutyChange
      setState({ onDutySince: change.onDutySince, pausedAt: change.pausedAt, pausedSeconds: change.pausedSeconds })
      return change
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión')
      return null
    } finally {
      setBusy(null)
    }
  }, [])

  return { state, busy, error, act }
}
