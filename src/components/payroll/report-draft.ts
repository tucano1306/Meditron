'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import type { MatchResult, TripMatch } from '@/lib/payroll-match'
import type { JobMatch, ReportSheet } from '@/lib/payroll-report'
import type { ReviewItem } from './report-review'

// La revisión de un reporte que quedó a medias: las fotos, lo que se leyó y lo
// que ya confirmaste. Se guarda en el aparato (IndexedDB, no en el servidor)
// para salir a mirar algo, o cerrar la app, y seguir sin subir la foto otra vez.

const DATABASE = 'meditron-reports'
const STORE = 'drafts'
const REVIEW_KEY = 'review'
const PHOTOS_KEY = 'photos'
/** Sube si cambia la forma de lo guardado: lo de la anterior se pone al día y lo demás se descarta */
const SHAPE = 2
const MAX_AGE_MS = 7 * 24 * 3600 * 1000
/** Si el aparato no responde, se abre sin la revisión guardada en vez de quedarse esperando */
const LOAD_TIMEOUT_MS = 2000

export interface ReportDraft {
  /** Cuenta dueña: otra cuenta en el mismo aparato no la ve */
  userId: string
  /** Compañía desde la que se leyó */
  companyId: string
  companyName: string
  /** Cuándo se leyó el reporte */
  readAt: number
  files: File[]
  /** Lo leído de cada foto, en el mismo orden (null: no se pudo leer) */
  sheets: (ReportSheet | null)[]
  items: ReviewItem[]
  result: MatchResult
  learn: boolean
  /** Trabajos tuyos que faltan por guardar */
  left: number
  /** Los trabajos que tenías abiertos; el último es el que estabas viendo */
  expanded: string[]
}

type SavedReview = Omit<ReportDraft, 'files'> & { shape: number; savedAt: number }
/** Van aparte: pesan mucho más y no cambian con cada confirmación */
type SavedPhotos = { readAt: number; files: File[] }

let opening: Promise<IDBDatabase> | null = null

function openDatabase(): Promise<IDBDatabase> {
  if (opening) return opening
  const request = new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1)
    open.onupgradeneeded = () => { open.result.createObjectStore(STORE) }
    open.onsuccess = () => {
      const db = open.result
      // Otra pestaña la quiere borrar o actualizar: se suelta y se abre de nuevo cuando haga falta
      db.onversionchange = () => { db.close(); opening = null }
      db.onclose = () => { opening = null }
      resolve(db)
    }
    open.onerror = () => reject(open.error)
    open.onblocked = () => reject(new Error('La base del aparato está ocupada'))
  })
  opening = request
  request.catch(() => { opening = null })
  return request
}

const finished = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve()
  tx.onerror = () => reject(tx.error)
  tx.onabort = () => reject(tx.error)
})

const valueOf = <T>(request: IDBRequest) => new Promise<T | undefined>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result as T | undefined)
  request.onerror = () => reject(request.error)
})

/** La de esta sesión. Si el aparato no deja guardar (modo privado), salir y volver igual funciona */
let memory: ReportDraft | null = null
/** Fotos que ya están guardadas, para no escribirlas otra vez */
let storedPhotos: readonly File[] | null = null
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(listener => listener())

/** De antes de que cada trabajo trajera lo acordado con la compañía: al abrirla se busca otra vez y se completa */
function fromShapeOne(saved: SavedReview): SavedReview {
  const complete = <T extends JobMatch | null>(job: T): T => (job?.mode === 'hourly' ? { vehicle: null, vehicleRates: [], guided: false, gratuities: [], minHours: null, ...job } : job)
  const matchOf = (match: TripMatch): TripMatch => ({ ...match, job: complete(match.job), candidates: match.candidates.map(complete) })
  return {
    ...saved,
    items: saved.items.map(item => ({ ...item, job: complete(item.job), match: matchOf(item.match), driveElsewhere: null })),
    result: { ...saved.result, matches: saved.result.matches.map(matchOf) },
  }
}

export async function saveDraft(draft: ReportDraft): Promise<void> {
  memory = draft
  changed()
  try {
    const db = await openDatabase()
    // Se borró o se cambió mientras se abría la base
    if (memory !== draft) return
    const tx = db.transaction(STORE, 'readwrite')
    const store = tx.objectStore(STORE)
    const { files, ...review } = draft
    if (storedPhotos !== files) store.put({ readAt: draft.readAt, files } satisfies SavedPhotos, PHOTOS_KEY)
    store.put({ ...review, shape: SHAPE, savedAt: Date.now() } satisfies SavedReview, REVIEW_KEY)
    await finished(tx)
    // Si se borró mientras se guardaba, las fotos ya no están
    if (memory?.files === files) storedPhotos = files
  } catch (error) {
    console.warn('La revisión del reporte solo queda en memoria:', error)
  }
}

/** Olvida la revisión guardada (al terminarla, al empezar otra o al cerrar sesión) */
export async function clearDraft(): Promise<void> {
  memory = null
  storedPhotos = null
  changed()
  try {
    const db = await openDatabase()
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).clear()
    await finished(tx)
  } catch { /* sin almacenamiento no hay nada que borrar */ }
}

async function readStored(userId: string): Promise<ReportDraft | null> {
  const db = await openDatabase()
  const store = db.transaction(STORE, 'readonly').objectStore(STORE)
  const [saved, photos] = await Promise.all([valueOf<SavedReview>(store.get(REVIEW_KEY)), valueOf<SavedPhotos>(store.get(PHOTOS_KEY))])
  if (!saved) return null
  const usable = (saved.shape === SHAPE || saved.shape === 1) && Date.now() - saved.savedAt <= MAX_AGE_MS && photos?.readAt === saved.readAt && photos.files.length === saved.sheets.length
  if (!usable) {
    await clearDraft()
    return null
  }
  if (saved.userId !== userId) return null
  const { userId: owner, companyId, companyName, readAt, sheets, items, result, learn, left, expanded } = saved.shape === SHAPE ? saved : fromShapeOne(saved)
  return { userId: owner, companyId, companyName, readAt, sheets, items, result, learn, left, expanded, files: photos.files }
}

export async function loadDraft(userId: string): Promise<ReportDraft | null> {
  if (memory) return memory.userId === userId ? memory : null
  try {
    const stored = await Promise.race([
      readStored(userId),
      new Promise<null>(resolve => { setTimeout(() => resolve(null), LOAD_TIMEOUT_MS) }),
    ])
    // Mientras se leía se pudo guardar una más nueva
    if (memory || !stored) return memory
    memory = stored
    storedPhotos = stored.files
    return stored
  } catch {
    return null
  }
}

export interface DraftSummary {
  companyId: string
  /** Trabajos leídos y los tuyos que faltan por guardar */
  total: number
  left: number
  jobIds: string[]
}

/** Queda algo por guardar: al abrir el reporte de esa compañía se sigue sola */
export const isUnfinished = ({ left }: Pick<DraftSummary, 'left'>) => left > 0

/** "2 trabajos leídos, falta 1 por guardar" */
export function draftLabel({ total, left }: Pick<DraftSummary, 'total' | 'left'>): string {
  const read = total === 1 ? '1 trabajo leído' : `${total} trabajos leídos`
  if (left === 0) return read
  return `${read}, ${left === 1 ? 'falta' : 'faltan'} ${left} por guardar`
}

/** La revisión que quedó a medias, para ofrecer seguirla donde se abre el reporte */
export function useReportDraft(): DraftSummary | null {
  const userId = useSession().data?.user?.id ?? null
  const [summary, setSummary] = useState<DraftSummary | null>(null)

  useEffect(() => {
    if (!userId) return
    let active = true
    const load = async () => {
      const draft = await loadDraft(userId)
      if (!active) return
      setSummary(draft && {
        companyId: draft.companyId,
        total: draft.items.length,
        left: draft.left,
        jobIds: draft.items.flatMap(item => (item.job ? [item.job.id] : [])),
      })
    }
    const listener = () => { void load() }
    listener()
    listeners.add(listener)
    return () => {
      active = false
      listeners.delete(listener)
    }
  }, [userId])

  return userId ? summary : null
}
