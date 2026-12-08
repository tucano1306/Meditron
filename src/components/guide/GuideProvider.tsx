'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useProfile } from '@/hooks/useProfile'
import {
  currentGuideStep,
  EMPTY_GUIDE_STORE,
  GUIDE_MISSION_TARGET,
  guideDoneCount,
  guideMission,
  guideModeOf,
  guideRoute,
  guideStepsFor,
  reviewGuide,
  type GuideMode,
  type GuideProgress,
  type GuideRoute,
  type GuideStep,
  type GuideStepId,
  type GuideStore,
} from '@/lib/guide'
import { WORK_ICONS } from '../WorkTypePicker'
import { GuideLevelUp } from './GuideLevelUp'
import { GuideSpotlight } from './GuideSpotlight'
import { GuideWelcome } from './GuideWelcome'

// Lleva la guía para empezar en toda la app: sabe qué niveles hizo la persona
// (lo pregunta al servidor al moverse por la app y cuando guarda algo), le da
// la bienvenida, festeja cada nivel nuevo y arranca cada misión llevándola a
// la pantalla y señalando dónde tocar.

const STORE_KEY = 'meditron_guide'
/** Pantallas principales: tienen la tarjeta de la misión y ahí sale la bienvenida */
const MISSION_PAGES = ['/mode-select', '/dashboard/payment', '/dashboard/hourly']
const NO_GUIDE_PAGES = new Set(['/', '/login', '/register'])
/** Lo que se pide al servidor mientras se usa la app, como mucho cada tanto */
const MIN_REFRESH_MS = 3_000
const SETTLE_MS = 600
/** Pedidos que no cambian los niveles */
const IGNORED_REQUESTS = ['/api/guide', '/api/version', '/api/auth', '/api/profile']

const STEP_IDS = new Set<string>(['company', 'vehicle', 'fuel', 'job', 'fuelCycle', 'paid'])

function readStore(userId: string): GuideStore {
  try {
    const raw = localStorage.getItem(`${STORE_KEY}:${userId}`)
    if (!raw) return EMPTY_GUIDE_STORE
    const value = JSON.parse(raw) as Partial<GuideStore> | null
    return {
      welcomed: value?.welcomed === true,
      hidden: value?.hidden === true,
      seen: Array.isArray(value?.seen) ? value.seen.filter((id): id is GuideStepId => STEP_IDS.has(id)) : null,
    }
  } catch {
    return EMPTY_GUIDE_STORE
  }
}

function writeStore(userId: string, store: GuideStore) {
  try {
    localStorage.setItem(`${STORE_KEY}:${userId}`, JSON.stringify(store))
  } catch { /* sin almacenamiento: se vuelve a revisar la próxima vez */ }
}

export interface GuideContextValue {
  steps: readonly GuideStep[]
  done: GuideProgress['done']
  /** Siguiente misión (null: completó el camino) */
  current: GuideStep | null
  doneCount: number
  /** Dónde lleva sus trabajos y cobros */
  mode: GuideMode
  hidden: boolean
  setHidden: (hidden: boolean) => void
  /** Lleva a la pantalla del nivel y señala dónde tocar */
  start: (step: GuideStepId, mode?: GuideMode) => void
}

const GuideContext = createContext<GuideContextValue | null>(null)

/** La guía de la persona; null si no tiene (cuenta de antes) o todavía no carga */
export function useGuide(): GuideContextValue | null {
  return useContext(GuideContext)
}

interface Spot {
  route: GuideRoute
  nonce: number
}

export function GuideProvider({ children }: { readonly children: ReactNode }) {
  const { data: session, status } = useSession()
  const userId = status === 'authenticated' ? session?.user?.id ?? null : null
  const firstName = (session?.user?.name ?? '').trim().split(/\s+/)[0] ?? ''
  const profile = useProfile()
  const workType = profile?.workType ?? null
  // Tiene guía si ya dijo a qué se dedica
  const hasGuide = profile !== null && guideStepsFor(workType) !== null
  const pathname = usePathname()
  const router = useRouter()
  const enabled = userId !== null && hasGuide && !NO_GUIDE_PAGES.has(pathname)

  // Lo del servidor y lo guardado, siempre de la cuenta que está adentro
  const [progressState, setProgressState] = useState<{ userId: string; progress: GuideProgress } | null>(null)
  const [storeState, setStoreState] = useState<{ userId: string; store: GuideStore } | null>(null)
  const progress = progressState && progressState.userId === userId ? progressState.progress : null
  const store = storeState && storeState.userId === userId ? storeState.store : null
  // Sus niveles: el de cobrar, solo si la app lleva lo que le pagan
  const tracksPay = progress?.tracksPay ?? true
  const steps = useMemo(() => (profile ? guideStepsFor(profile.workType, tracksPay) : null), [profile, tracksPay])

  const [welcome, setWelcome] = useState(false)
  const [levelUp, setLevelUp] = useState<GuideStep | null>(null)
  const [spot, setSpot] = useState<Spot | null>(null)

  const lastFetch = useRef(0)
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)

  const load = useCallback(async () => {
    if (!userId || !hasGuide) return
    lastFetch.current = Date.now()
    try {
      const res = await fetch('/api/guide', { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) return
      const data = json.data as GuideProgress
      const stepsNow = guideStepsFor(workType, data.tracksPay)
      if (!stepsNow) return
      const review = reviewGuide(readStore(userId), stepsNow, data)
      writeStore(userId, review.store)
      setStoreState({ userId, store: review.store })
      setProgressState({ userId, progress: data })
      if (review.welcome) setWelcome(true)
      if (review.completed) {
        setSpot(null)
        setLevelUp(review.completed)
      }
    } catch { /* sin conexión: se revisa en el próximo cambio */ }
  }, [userId, hasGuide, workType])

  /** Pide el progreso pronto, sin repetir pedidos seguidos */
  const schedule = useCallback(() => {
    if (pending.current) return
    const wait = Math.max(SETTLE_MS, lastFetch.current + MIN_REFRESH_MS - Date.now())
    pending.current = setTimeout(() => {
      pending.current = null
      void load()
    }, wait)
  }, [load])

  useEffect(() => () => {
    if (pending.current) clearTimeout(pending.current)
  }, [])

  const complete = progress !== null && steps !== null && currentGuideStep(steps, progress.done) === null
  // Completó el camino o escondió la guía: no hace falta seguir preguntando
  const watching = enabled && !(progress !== null && (complete || store?.hidden === true))

  // Al moverse por la app
  useEffect(() => {
    if (watching) schedule()
  }, [watching, pathname, schedule])

  // Al volver a la app y cuando guarda algo (cualquier pedido a la API)
  useEffect(() => {
    if (!watching) return
    const onShow = () => {
      if (document.visibilityState === 'visible') schedule()
    }
    document.addEventListener('visibilitychange', onShow)
    globalThis.addEventListener('focus', onShow)

    let observer: PerformanceObserver | null = null
    if (typeof PerformanceObserver !== 'undefined') {
      observer = new PerformanceObserver(list => {
        const changed = list.getEntries().some(entry => entry.name.includes('/api/') && !IGNORED_REQUESTS.some(path => entry.name.includes(path)))
        if (changed) schedule()
      })
      try {
        observer.observe({ type: 'resource', buffered: false })
      } catch {
        observer = null
      }
    }
    return () => {
      document.removeEventListener('visibilitychange', onShow)
      globalThis.removeEventListener('focus', onShow)
      observer?.disconnect()
    }
  }, [watching, schedule])

  const updateStore = useCallback((change: Partial<GuideStore>) => {
    if (!userId) return
    const next = { ...readStore(userId), ...change }
    writeStore(userId, next)
    setStoreState({ userId, store: next })
  }, [userId])

  const mode = guideModeOf(progress, workType)
  const openJob = progress?.openJob ?? null

  const launch = useCallback((route: GuideRoute) => {
    setWelcome(false)
    setLevelUp(null)
    setSpot(prev => ({ route, nonce: (prev?.nonce ?? 0) + 1 }))
    // Si algo de lo que hay que tocar ya está en esta pantalla, se queda aquí
    const here = route.targets.some(target => document.querySelector(`[data-guide="${target.id}"]`) !== null)
    if (!here && pathname !== route.href) router.push(route.href)
  }, [pathname, router])

  /** Señala la tarjeta de la misión de la pantalla en que está (o la del inicio) */
  const pointToMission = useCallback((text: string) => {
    launch({ href: MISSION_PAGES.includes(pathname) ? pathname : '/mode-select', targets: [{ id: GUIDE_MISSION_TARGET, text }] })
  }, [launch, pathname])

  const start = useCallback((step: GuideStepId, chosen?: GuideMode) => {
    updateStore({ hidden: false })
    // La compañía depende de cómo le pagan: lo elige en la tarjeta de la misión
    if (step === 'company' && !chosen) pointToMission('Elige cómo te pagan.')
    else launch(guideRoute(step, chosen ?? mode, openJob))
  }, [updateStore, pointToMission, launch, mode, openJob])

  const value = useMemo<GuideContextValue | null>(() => {
    if (!enabled || !steps || !progress || !store) return null
    return {
      steps,
      done: progress.done,
      current: guideMission(steps, progress),
      doneCount: guideDoneCount(steps, progress.done),
      mode,
      hidden: store.hidden,
      setHidden: hidden => updateStore({ hidden }),
      start,
    }
  }, [enabled, steps, progress, store, mode, updateStore, start])

  const closeWelcome = () => {
    setWelcome(false)
    updateStore({ welcomed: true })
  }

  return (
    <GuideContext.Provider value={value}>
      {children}
      {value && welcome && MISSION_PAGES.includes(pathname) && (
        <GuideWelcome
          name={firstName}
          icon={WORK_ICONS[workType ?? 'other']}
          steps={value.steps}
          onClose={closeWelcome}
          onStart={() => {
            closeWelcome()
            pointToMission('¡Aquí está tu primera misión! Tócala.')
          }}
        />
      )}
      {value && levelUp && (
        <GuideLevelUp
          step={levelUp}
          steps={value.steps}
          doneCount={value.doneCount}
          next={value.current}
          onClose={() => setLevelUp(null)}
          onNext={() => value.current && start(value.current.id)}
        />
      )}
      {value && spot && !welcome && !levelUp && (
        <GuideSpotlight key={spot.nonce} route={spot.route} onDone={() => setSpot(null)} />
      )}
    </GuideContext.Provider>
  )
}
