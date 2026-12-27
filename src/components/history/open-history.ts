// Qué historial de cliente está abierto: lo abre cualquier tarjeta (sus
// estrellas o su marca de propina) y lo muestra ClientHistoryHost, que está una
// sola vez en la app.

import type { HistoryTarget } from '@/lib/client-history'

let current: HistoryTarget | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

export function openClientHistory(target: HistoryTarget): void {
  current = target
  emit()
}

export function closeClientHistory(): void {
  current = null
  emit()
}

export function subscribeClientHistory(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const openHistoryTarget = (): HistoryTarget | null => current
