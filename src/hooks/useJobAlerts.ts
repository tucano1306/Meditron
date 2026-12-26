'use client'

import { useEffect, useState } from 'react'

// Los avisos de trabajos en este teléfono (Web Push): si se pueden, si están
// activados, y activarlos, probarlos o quitarlos. El servidor guarda la
// suscripción (/api/push) y public/sw.js muestra los avisos.

export type JobAlertsStatus = 'checking' | 'unsupported' | 'denied' | 'off' | 'on'

export interface JobAlertsNote {
  tone: 'ok' | 'error'
  text: string
}

/** Todas las tarjetas de avisos a la vista cambian juntas */
const listeners = new Set<(status: JobAlertsStatus) => void>()

function publish(status: JobAlertsStatus) {
  for (const listener of listeners) listener(status)
}

function isSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

/** La llave en base64url como la pide pushManager.subscribe */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=')
  const raw = atob(base64)
  const bytes = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return bytes
}

function sameKey(current: ArrayBuffer | null, wanted: Uint8Array): boolean {
  if (!current) return false
  const bytes = new Uint8Array(current)
  return bytes.length === wanted.length && bytes.every((byte, i) => byte === wanted[i])
}

async function readyRegistration(): Promise<ServiceWorkerRegistration> {
  if (!await navigator.serviceWorker.getRegistration()) await navigator.serviceWorker.register('/sw.js')
  return navigator.serviceWorker.ready
}

async function appKey(): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch('/api/push')
  const json = await res.json()
  if (!json.success) throw new Error(json.error ?? 'Sin llave')
  return keyBytes(json.data.publicKey as string)
}

/** La suscripción de este teléfono con la llave de la app (la crea si hace falta), guardada en el servidor */
async function subscribeHere(registration: ServiceWorkerRegistration): Promise<void> {
  const key = await appKey()
  let subscription = await registration.pushManager.getSubscription()
  if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
    await subscription.unsubscribe()
    subscription = null
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  const res = await fetch('/api/push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  })
  if (!res.ok) throw new Error('No se guardó')
}

/** Una vez por visita, la suscripción que ya había se le recuerda al servidor */
let refreshed: Promise<void> | null = null

async function currentStatus(): Promise<JobAlertsStatus> {
  if (!isSupported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()
  if (!registration || !subscription || Notification.permission !== 'granted') return 'off'
  // Por si el servidor la olvidó (el teléfono no la aceptó un día) o cambió la llave
  refreshed ??= subscribeHere(registration).catch(() => {
    refreshed = null
  })
  return 'on'
}

/** Desde qué pantalla se pide: el aviso de prueba abre esa */
function currentMode(): 'payment' | 'hourly' {
  return globalThis.location?.pathname.startsWith('/dashboard/hourly') ? 'hourly' : 'payment'
}

export function useJobAlerts() {
  const [status, setStatus] = useState<JobAlertsStatus>('checking')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<JobAlertsNote | null>(null)

  useEffect(() => {
    let active = true
    const listener = (next: JobAlertsStatus) => {
      if (active) setStatus(next)
    }
    const check = () => {
      currentStatus().then(listener, () => listener('off'))
    }
    // Al volver a la app (quizá abrió el permiso en Ajustes) se mira otra vez
    const onVisible = () => {
      if (document.visibilityState === 'visible') check()
    }
    listeners.add(listener)
    check()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      active = false
      listeners.delete(listener)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  /** Dice si quedaron activados */
  const enable = async (): Promise<boolean> => {
    setBusy(true)
    setNote(null)
    try {
      // El teléfono pregunta: «¿Permitir que Meditron te envíe notificaciones?»
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        publish(permission === 'denied' ? 'denied' : 'off')
        if (permission !== 'denied') setNote({ tone: 'error', text: 'Toca «Permitir» cuando el teléfono pregunte' })
        return false
      }
      const registration = await readyRegistration()
      // Por si el teléfono tiene todavía el service worker de antes, sin avisos
      await registration.update().catch(() => undefined)
      await subscribeHere(registration)
      publish('on')
      return true
    } catch {
      setNote({ tone: 'error', text: 'No se pudieron activar. Revisa la conexión e inténtalo otra vez' })
      return false
    } finally {
      setBusy(false)
    }
  }

  const disable = async () => {
    setBusy(true)
    setNote(null)
    try {
      const registration = await navigator.serviceWorker.getRegistration()
      const subscription = await registration?.pushManager.getSubscription()
      if (subscription) {
        await fetch('/api/push', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        }).catch(() => undefined)
        await subscription.unsubscribe().catch(() => false)
      }
      publish('off')
    } finally {
      setBusy(false)
    }
  }

  /** Un aviso de prueba ya o, con later, a los 10 segundos: para oírlo con la app cerrada */
  const test = async (options: { later?: boolean } = {}) => {
    const later = options.later === true
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch('/api/push/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: currentMode(), later }),
      })
      const json = await res.json()
      if (!json.success) {
        setNote({ tone: 'error', text: json.error ?? 'No se pudo mandar el aviso de prueba' })
      } else if (later && json.data.devices > 0) {
        setNote({ tone: 'ok', text: `Ahora sal de la app o bloquea el teléfono: en ${json.data.seconds} segundos te llega el aviso` })
      } else if (!later && json.data.delivered > 0) {
        setNote({ tone: 'ok', text: 'Aviso enviado: debe sonar en unos segundos' })
      } else {
        // El servidor ya no tiene este teléfono: hay que activarlos otra vez
        publish('off')
        setNote({ tone: 'error', text: 'No llegó a este teléfono: toca «Activar avisos» otra vez' })
      }
    } catch {
      setNote({ tone: 'error', text: 'Sin conexión: inténtalo otra vez' })
    } finally {
      setBusy(false)
    }
  }

  return { status, busy, note, enable, disable, test }
}
