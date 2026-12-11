'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import type { ExitState } from '@/lib/auto-save'

// Pantallas de editar sin botón Guardar: el formulario cuenta qué cambió y si
// se puede guardar (usePublishExit); la hoja, al cerrar o volver, lo guarda y
// sale, o se queda con el motivo si no se pudo (useSaveOnExit).

/** El formulario deja a la vista de la hoja cómo está lo que se edita */
export function usePublishExit<D>(exitRef: RefObject<ExitState<D> | null> | undefined, state: ExitState<D>): void {
  useEffect(() => {
    if (exitRef) exitRef.current = state
  })
}

interface SaveOnExitOptions<D, R> {
  /** Guarda lo cambiado; lo que devuelve se pasa a `go` */
  readonly save: (draft: D, changes: string[]) => Promise<R>
  /**
   * La app se va a segundo plano o se cierra con cambios que se pueden guardar:
   * se mandan sin esperar respuesta (fetch con keepalive)
   */
  readonly onHide?: (draft: D) => void
}

export function useSaveOnExit<D, R>({ save, onHide }: SaveOnExitOptions<D, R>) {
  const exitRef = useRef<ExitState<D> | null>(null)
  const [saving, setSaving] = useState(false)
  /** Se intentó salir y no se guardó: por qué */
  const [problem, setProblem] = useState<string | null>(null)

  const hideRef = useRef(onHide)
  useEffect(() => { hideRef.current = onHide })
  useEffect(() => {
    const onVisibility = () => {
      const exit = exitRef.current
      if (document.visibilityState !== 'hidden' || !exit || exit.changes.length === 0 || exit.blocked) return
      hideRef.current?.(exit.draft)
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  /** Sale sin guardar (lo de esta edición ya no cuenta) */
  const discard = (go: (saved: R | null) => void) => {
    exitRef.current = null
    setProblem(null)
    go(null)
  }

  /** Salir: sin cambios sale; con cambios los guarda y sale; si no se puede, se queda con el motivo */
  const leave = async (go: (saved: R | null) => void) => {
    if (saving) return
    const exit = exitRef.current
    if (!exit || exit.changes.length === 0) {
      discard(go)
      return
    }
    if (exit.blocked) {
      setProblem(exit.blocked)
      return
    }
    setSaving(true)
    setProblem(null)
    try {
      const saved = await save(exit.draft, exit.changes)
      exitRef.current = null
      go(saved)
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Error de conexión')
    } finally {
      setSaving(false)
    }
  }

  return { exitRef, saving, problem, leave, discard, dismiss: () => setProblem(null) }
}
