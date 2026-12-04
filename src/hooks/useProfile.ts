'use client'

import { useEffect, useSyncExternalStore } from 'react'
import { useSession } from 'next-auth/react'
import type { WorkType } from '@/lib/work-profiles'

// Perfil de la persona (nombre, empresa y a qué se dedica) compartido por toda
// la app. Igual que las compañías, va marcado con la cuenta a la que
// pertenece: si entra otra persona en el mismo teléfono nunca ve el anterior.

export interface Profile {
  name: string | null
  businessName: string | null
  /** null: cuenta de antes que todavía no eligió */
  workType: WorkType | null
  /** Creador de la aplicación: el único que crea empresas y es administrador */
  isAppOwner: boolean
}

interface ProfileState {
  /** Cuenta dueña del perfil; null = todavía no se sabe */
  owner: string | null
  profile: Profile | null
}

/** Siempre el mismo objeto: React exige una instantánea estable en el servidor */
const EMPTY: ProfileState = { owner: null, profile: null }

let state: ProfileState = EMPTY
let inflight: Promise<Profile> | null = null
/** Sube al cerrar sesión: lo que llegue de pedidos anteriores se descarta */
let generation = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function setState(next: ProfileState) {
  state = next
  listeners.forEach(listener => listener())
}

const getSnapshot = () => state
const getServerSnapshot = () => EMPTY

/** Olvida el perfil guardado en memoria (al cerrar sesión). */
export function resetProfile(): void {
  generation += 1
  inflight = null
  setState(EMPTY)
}

/** Vuelve a pedir el perfil al servidor y avisa a todos los componentes. */
export function refreshProfile(): Promise<Profile> {
  if (inflight) return inflight
  const startedIn = generation
  const request: Promise<Profile> = fetch('/api/profile')
    .then(res => res.json())
    .then(json => {
      if (!json.success) throw new Error(json.error || 'Error al cargar tu perfil')
      const profile = json.data as Profile
      if (startedIn === generation) setState({ ...state, profile })
      return profile
    })
    .finally(() => {
      if (inflight === request) inflight = null
    })
  inflight = request
  return request
}

/** Guarda a qué se dedica la persona; devuelve el error o null. */
export async function saveWorkType(workType: WorkType): Promise<string | null> {
  const startedIn = generation
  try {
    const res = await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workType }),
    })
    const json = await res.json()
    if (!json.success) return json.error || 'No se pudo guardar'
    if (startedIn === generation) setState({ ...state, profile: json.data as Profile })
    return null
  } catch {
    return 'Error de conexión'
  }
}

export function useProfile(): Profile | null {
  const { data: session } = useSession()
  const userId = session?.user?.id ?? null
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)

  useEffect(() => {
    if (!userId) return
    if (state.owner === null) {
      // Lo que haya llegado desde el último cierre de sesión es de esta cuenta
      setState({ owner: userId, profile: state.profile })
    } else if (state.owner !== userId) {
      // Entró otra cuenta sin cerrar sesión antes: se empieza de cero
      resetProfile()
      setState({ owner: userId, profile: null })
    }
    if (state.profile === null) refreshProfile().catch(err => console.error(err))
  }, [userId])

  return userId && snapshot.owner === userId ? snapshot.profile : null
}
