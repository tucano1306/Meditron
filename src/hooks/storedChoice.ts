'use client'

import { useSyncExternalStore } from 'react'

// Una elección del usuario que se recuerda en el teléfono (localStorage) y se
// comparte al instante entre los componentes y las pestañas que la usan.

export interface StoredChoice<T extends string> {
  /** La elección actual (en el servidor, la de siempre) */
  readonly useChoice: () => T
  readonly set: (value: T) => void
}

export function storedChoice<T extends string>(key: string, values: readonly T[], fallback: T): StoredChoice<T> {
  const listeners = new Set<() => void>()
  /** Por si el navegador no deja guardar (modo privado) */
  let memory: T | null = null

  const read = (): T => {
    if (memory) return memory
    try {
      const saved = localStorage.getItem(key)
      return values.find(value => value === saved) ?? fallback
    } catch {
      return fallback
    }
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    // La cambió otra pestaña: manda lo guardado
    const onStorage = (e: StorageEvent) => {
      if (e.key !== key) return
      memory = null
      listener()
    }
    window.addEventListener('storage', onStorage)
    return () => {
      listeners.delete(listener)
      window.removeEventListener('storage', onStorage)
    }
  }

  const set = (value: T) => {
    memory = value
    try {
      localStorage.setItem(key, value)
    } catch { /* queda en memoria */ }
    listeners.forEach(listener => listener())
  }

  const useChoice = () => useSyncExternalStore(subscribe, read, () => fallback)

  return { useChoice, set }
}
