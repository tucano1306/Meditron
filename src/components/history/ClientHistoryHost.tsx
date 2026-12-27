'use client'

import { useSyncExternalStore } from 'react'
import { ClientHistorySheet } from './ClientHistorySheet'
import { closeClientHistory, openHistoryTarget, subscribeClientHistory } from './open-history'

// El historial del cliente que se abrió desde una tarjeta (ver open-history)
export function ClientHistoryHost() {
  const target = useSyncExternalStore(subscribeClientHistory, openHistoryTarget, () => null)
  if (!target) return null
  return <ClientHistorySheet key={`${target.kind}:${target.id}`} target={target} onClose={closeClientHistory} />
}
