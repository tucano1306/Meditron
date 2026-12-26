'use client'

import { useEffect, useState } from 'react'
import { lastDelivery, type AlertDelivery } from '@/lib/alert-delivery'

/**
 * El último aviso que llegó a este teléfono (src/lib/alert-delivery.ts). Se lee
 * al abrir, al volver a la app y cuando llega uno con la app abierta.
 */
export function useAlertDelivery(): AlertDelivery | null {
  const [delivery, setDelivery] = useState<AlertDelivery | null>(null)

  useEffect(() => {
    let active = true
    const load = () => {
      lastDelivery().then(next => {
        if (active) setDelivery(next)
      }, () => undefined)
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') load()
    }
    const onMessage = (event: MessageEvent) => {
      if ((event.data as { type?: string } | null)?.type === 'JOB_ALERT') load()
    }
    load()
    document.addEventListener('visibilitychange', onVisible)
    navigator.serviceWorker?.addEventListener('message', onMessage)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVisible)
      navigator.serviceWorker?.removeEventListener('message', onMessage)
    }
  }, [])

  return delivery
}
