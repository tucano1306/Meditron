'use client'

import { useSyncExternalStore } from 'react'

// Ver lo ganado con o sin propinas (se recuerda en el teléfono).

export type TipsView = 'with' | 'without'

const STORAGE_KEY = 'meditron_pay_tips_view'
const listeners = new Set<() => void>()
/** Por si el navegador no deja guardar (modo privado) */
let memory: TipsView | null = null

function read(): TipsView {
  if (memory) return memory
  try {
    return localStorage.getItem(STORAGE_KEY) === 'without' ? 'without' : 'with'
  } catch {
    return 'with'
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  // Lo cambió otra pestaña: manda lo guardado
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY) return
    memory = null
    listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function setTipsView(view: TipsView) {
  memory = view
  try {
    localStorage.setItem(STORAGE_KEY, view)
  } catch { /* queda en memoria */ }
  listeners.forEach(listener => listener())
}

export function useTipsView(): TipsView {
  return useSyncExternalStore(subscribe, read, () => 'with')
}
