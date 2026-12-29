'use client'

// El rating del pasajero en la app (ver src/lib/passenger-rating.ts): las
// estrellas de cada nivel, la lista de lo que dijeron los choferes y la tarjeta
// «¿Cómo fue el pasajero?» del trabajo terminado. La primera vez que calificas
// pide tu nombre; después va solo (se cambia en Ajustes).

import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, Star, UserRound } from 'lucide-react'
import {
  CARD_RATINGS, MAX_DRIVER_NAME, RATING_LEVELS, ratingLabel, ratingLabelEn,
  type DriverRating, type PassengerRatingView, type RatingEntryKind, type RatingLevel,
} from '@/lib/passenger-rating'
import { formatDateInFlorida } from '@/lib/utils'

const TONES: Record<RatingLevel, { pill: string; chosen: string }> = {
  4: { pill: 'bg-emerald-50 text-emerald-700', chosen: 'border-emerald-500 bg-emerald-50 text-emerald-800 ring-2 ring-emerald-500/30' },
  3: { pill: 'bg-sky-50 text-sky-700', chosen: 'border-sky-500 bg-sky-50 text-sky-800 ring-2 ring-sky-500/30' },
  2: { pill: 'bg-amber-50 text-amber-800', chosen: 'border-amber-500 bg-amber-50 text-amber-900 ring-2 ring-amber-500/30' },
  1: { pill: 'bg-rose-50 text-rose-700', chosen: 'border-rose-500 bg-rose-50 text-rose-800 ring-2 ring-rose-500/30' },
}

/** Cuatro estrellas: llenas hasta el nivel (Muy bueno 4 … Malo 1) */
export function RatingStars({ level, size = 'sm' }: { readonly level: RatingLevel; readonly size?: 'sm' | 'md' }) {
  const icon = size === 'md' ? 'h-4 w-4' : 'h-3 w-3'
  return (
    <span className="inline-flex flex-shrink-0 items-center gap-px" aria-hidden data-stars={level}>
      {Array.from({ length: RATING_LEVELS.length }, (_, i) => (
        <Star key={i} className={`${icon} ${i < level ? 'fill-current' : 'opacity-35'}`} />
      ))}
    </span>
  )
}

/** "★★★★ Muy bueno" en su color */
export function RatingPill({ level }: { readonly level: RatingLevel }) {
  return (
    <span className={`inline-flex flex-shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${TONES[level].pill}`}>
      <RatingStars level={level} />
      <span data-en={ratingLabelEn(level)}>{ratingLabel(level)}</span>
    </span>
  )
}

const dateOf = (iso: string) => formatDateInFlorida(iso, { day: 'numeric', month: 'short' })

interface RatingListProps {
  readonly ratings: readonly DriverRating[]
  /** En la tarjeta de Próximos: hasta CARD_RATINGS y sin la fecha */
  readonly compact?: boolean
  readonly className?: string
}

/** Lo que dijeron los choferes del pasajero: el nivel y quién lo dio, el más nuevo primero */
export function PassengerRatingList({ ratings, compact = false, className = '' }: RatingListProps) {
  if (ratings.length === 0) return null
  const shown = compact ? ratings.slice(0, CARD_RATINGS) : ratings
  return (
    <ul className={`space-y-1 ${className}`} data-passenger-ratings={ratings.length}>
      {shown.map(rating => (
        <li key={`${rating.driver}:${rating.at}`} className="flex min-w-0 items-center gap-1.5 text-[12px]" data-passenger-rating={rating.level}>
          <RatingPill level={rating.level} />
          {/* El nombre que eligió el chofer: no se traduce */}
          <span className={`min-w-0 truncate font-semibold ${rating.you ? 'text-ink-2' : 'text-ink'}`} translate={rating.you ? undefined : 'no'}>{rating.driver}</span>
          {!compact && <span className="flex-shrink-0 text-ink-3">· {dateOf(rating.at)}</span>}
        </li>
      ))}
      {ratings.length > shown.length && <li className="pl-1 text-[11px] font-semibold text-ink-3">+{ratings.length - shown.length} más</li>}
    </ul>
  )
}

/** En la tarjeta del próximo: «Rating del pasajero» y hasta dos choferes */
export function PassengerRatingLine({ view, className = '' }: { readonly view: PassengerRatingView | null | undefined; readonly className?: string }) {
  if (!view || view.ratings.length === 0) return null
  return (
    <div className={className} data-rating-line="">
      <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-ink-3">Rating del pasajero</p>
      <PassengerRatingList ratings={view.ratings} compact />
    </div>
  )
}

/** En la hoja del próximo: todos los choferes con su fecha, o que nadie lo calificó todavía */
export function PassengerRatingBlock({ view, className = '' }: { readonly view: PassengerRatingView | null | undefined; readonly className?: string }) {
  if (!view || (view.ratings.length === 0 && !(view.named && view.shared))) return null
  return (
    <div className={`rounded-xl bg-ink/[0.04] px-3 py-2 ${className}`} data-rating-block="">
      <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-ink-3">Rating del pasajero</p>
      {view.ratings.length > 0
        ? <PassengerRatingList ratings={view.ratings} />
        : <p className="text-[12px] text-ink-3">Ningún chofer de Larry&apos;s lo ha calificado todavía.</p>}
    </div>
  )
}

// ── Leer y guardar ───────────────────────────────────────────────────────────

interface Loaded {
  view: PassengerRatingView
  driverName: string | null
}

export async function loadPassengerRating(kind: RatingEntryKind | 'upcoming', id: string): Promise<Loaded | null> {
  try {
    const res = await fetch(`/api/passenger-ratings?${kind}=${encodeURIComponent(id)}`)
    const data = await res.json().catch(() => null)
    const view = data?.success ? data.data?.[kind]?.[id] as PassengerRatingView | undefined : undefined
    return view ? { view, driverName: typeof data.data.driverName === 'string' ? data.data.driverName : null } : null
  } catch {
    return null
  }
}

type SaveResult =
  | { ok: true; view: PassengerRatingView; driverName: string }
  | { ok: false; error: string; needName?: boolean; suggestion?: string | null }

async function saveRating(kind: RatingEntryKind, id: string, level: RatingLevel, driverName?: string): Promise<SaveResult> {
  try {
    const res = await fetch('/api/passenger-ratings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, id, level, ...(driverName === undefined ? {} : { driverName }) }),
    })
    const data = await res.json().catch(() => null)
    if (data?.success) return { ok: true, view: data.data.view, driverName: data.data.driverName }
    return { ok: false, error: data?.error || 'No se pudo guardar el rating', needName: data?.needName === true, suggestion: data?.suggestion ?? null }
  } catch {
    return { ok: false, error: 'Error de conexión' }
  }
}

async function removeRating(kind: RatingEntryKind, id: string): Promise<PassengerRatingView | null> {
  try {
    const res = await fetch(`/api/passenger-ratings?kind=${kind}&id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    const data = await res.json().catch(() => null)
    return data?.success ? data.data.view as PassengerRatingView : null
  } catch {
    return null
  }
}

/** El rating de un trabajo o próximo, leído al abrirlo */
export function usePassengerRating(kind: RatingEntryKind | 'upcoming', id: string | null) {
  const key = id ? `${kind}:${id}` : ''
  const [loaded, setLoaded] = useState<{ key: string; value: Loaded | null }>({ key: '', value: null })
  useEffect(() => {
    if (!id) return
    let alive = true
    void loadPassengerRating(kind, id).then(value => {
      if (alive) setLoaded({ key: `${kind}:${id}`, value })
    })
    return () => { alive = false }
  }, [kind, id])
  return loaded.key === key && key ? loaded.value : null
}

// ── La tarjeta del trabajo ───────────────────────────────────────────────────

interface PassengerRatingCardProps {
  readonly kind: RatingEntryKind
  readonly id: string
  /** Terminado: se puede calificar */
  readonly closed: boolean
  /** Recién terminado: se ilumina y se pone a la vista */
  readonly highlight?: boolean
  /** Por Hora: sin el pasajero del correo no hay nada que mostrar */
  readonly hideUnnamed?: boolean
  readonly className?: string
}

/**
 * En el trabajo: lo que dijeron los choferes de ese pasajero y, si ya terminó,
 * «¿Cómo fue el pasajero?» con los cuatro niveles. Toca uno y queda guardado.
 */
export function PassengerRatingCard({ kind, id, closed, highlight = false, hideUnnamed = false, className = '' }: PassengerRatingCardProps) {
  const loaded = usePassengerRating(kind, id)
  const [saved, setSaved] = useState<Loaded | null>(null)
  const [busy, setBusy] = useState<RatingLevel | 'remove' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // La primera vez: tu nombre, con el nivel que tocaste
  const [asking, setAsking] = useState<{ level: RatingLevel; name: string } | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const box = useRef<HTMLElement | null>(null)
  const current = saved ?? loaded
  const view = current?.view ?? null

  // Recién cerrado: la tarjeta se pone a la vista para calificar
  const showNow = highlight && closed && Boolean(view?.named)
  useEffect(() => {
    if (showNow) box.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [showNow])

  if (!view) return null
  const canRate = closed && view.named
  if (!canRate && view.ratings.length === 0 && (hideUnnamed || !closed || view.named) && view.mine === null) return null

  const done = (result: SaveResult) => {
    if (result.ok) {
      setSaved({ view: result.view, driverName: result.driverName })
      setAsking(null)
      setError(null)
      setNote(result.view.shared
        ? `Guardado. Lo ven los choferes de Larry's como «${result.driverName}».`
        : 'Guardado. Solo lo ves tú: este trabajo no es de Larry\'s.')
      return
    }
    if (result.needName) {
      setError(null)
      return
    }
    setError(result.error)
  }

  const choose = async (level: RatingLevel) => {
    if (busy) return
    setNote(null)
    if (!current?.driverName) {
      // La primera vez se pide el nombre con que te verán los otros choferes
      const proposed = asking?.name ?? ''
      setAsking({ level, name: proposed })
      if (!proposed) {
        void fetch('/api/driver-profile').then(res => res.json()).then(data => {
          const suggestion = typeof data?.data?.suggestion === 'string' ? data.data.suggestion : ''
          setAsking(was => (was && !was.name ? { ...was, name: suggestion } : was))
        }).catch(() => {})
      }
      return
    }
    setBusy(level)
    const result = await saveRating(kind, id, level)
    setBusy(null)
    if (!result.ok && result.needName) setAsking({ level, name: result.suggestion ?? '' })
    done(result)
  }

  const saveWithName = async () => {
    if (!asking || busy) return
    const name = asking.name.trim()
    if (!name) {
      setError('Escribe tu nombre')
      return
    }
    setBusy(asking.level)
    const result = await saveRating(kind, id, asking.level, name)
    setBusy(null)
    done(result)
  }

  const remove = async () => {
    if (busy) return
    setBusy('remove')
    const next = await removeRating(kind, id)
    setBusy(null)
    if (!next) {
      setError('No se pudo quitar el rating')
      return
    }
    setSaved({ view: next, driverName: current?.driverName ?? null })
    setNote(null)
  }

  const chosen = asking?.level ?? view.mine
  return (
    <section
      ref={box}
      data-passenger-rating-card={kind}
      className={`rounded-2xl border p-3.5 transition-shadow ${showNow && view.mine === null ? 'border-amber-300 bg-amber-50/60 shadow-[0_0_0_4px_rgba(245,158,11,0.18)]' : 'border-ink/[0.09] bg-white'} ${className}`}
    >
      <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-ink-2">
        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" aria-hidden /> Rating del pasajero
      </p>

      {view.ratings.length > 0 ? (
        <div className="mt-2">
          <p className="mb-1 text-[12px] text-ink-2">{view.shared ? 'Lo que dicen los choferes de Larry\'s:' : 'Tus ratings de antes en esta compañía:'}</p>
          <PassengerRatingList ratings={view.ratings} />
        </div>
      ) : view.named && view.shared ? (
        <p className="mt-1.5 text-[12px] text-ink-3">Ningún chofer de Larry&apos;s lo ha calificado todavía.</p>
      ) : null}

      {closed && !view.named && view.mine === null && (
        <p className="mt-2 text-[12px] text-ink-2">Para calificarlo, escribe abajo su nombre y apellido.</p>
      )}

      {(canRate || view.mine !== null) && (
        <div className="mt-3">
          <p className="text-[14px] font-bold text-ink">¿Cómo fue el pasajero?</p>
          <div className="mt-2 grid grid-cols-2 gap-2" role="radiogroup" aria-label="¿Cómo fue el pasajero?">
            {RATING_LEVELS.map(level => {
              const on = chosen === level
              return (
                <button
                  key={level}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  data-rate-level={level}
                  disabled={busy !== null || !canRate}
                  onClick={() => void choose(level)}
                  className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-[13px] font-bold leading-tight transition-transform active:scale-[0.97] disabled:opacity-60 touch-manipulation ${on ? TONES[level].chosen : 'border-ink/[0.12] bg-white text-ink-2'}`}
                >
                  {busy === level ? <Loader2 className="h-4 w-4 animate-spin" /> : <RatingStars level={level} size="md" />}
                  <span className="whitespace-nowrap" data-en={ratingLabelEn(level)}>{ratingLabel(level)}</span>
                </button>
              )
            })}
          </div>

          {asking && (
            <div className="mt-3 space-y-2 rounded-xl bg-ink/[0.04] p-3" data-driver-name-ask="">
              <label className="block text-[13px] font-semibold text-ink" htmlFor={`driver-name-${id}`}>
                Tu nombre para los otros choferes
              </label>
              <div className="flex items-center gap-2">
                <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-white text-ink-3"><UserRound className="h-5 w-5" /></span>
                <input
                  id={`driver-name-${id}`}
                  value={asking.name}
                  maxLength={MAX_DRIVER_NAME}
                  autoComplete="name"
                  translate="no"
                  onChange={event => setAsking({ ...asking, name: event.target.value })}
                  onKeyDown={event => { if (event.key === 'Enter') void saveWithName() }}
                  placeholder="Ej.: Pedro"
                  className="min-w-0 flex-1 rounded-xl border border-ink/[0.15] bg-white px-3 py-2.5 text-[15px] text-ink outline-none focus:border-brand"
                />
              </div>
              <p className="text-[11px] text-ink-3">Se pide una sola vez: tus ratings de ahora en adelante llevan este nombre. Lo cambias en Ajustes.</p>
              <div className="flex gap-2">
                <button type="button" onClick={() => setAsking(null)} disabled={busy !== null} className="flex-1 rounded-xl border border-ink/[0.12] bg-white py-2.5 text-[13px] font-semibold text-ink-2 touch-manipulation">
                  Cancelar
                </button>
                <button type="button" onClick={() => void saveWithName()} disabled={busy !== null} className="flex flex-[2] items-center justify-center gap-1.5 rounded-xl bg-brand-gradient py-2.5 text-[14px] font-bold text-white shadow-hero disabled:opacity-60 touch-manipulation">
                  {busy !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Guardar
                </button>
              </div>
            </div>
          )}

          {note && <p className="mt-2 text-[12px] font-semibold text-emerald-700" data-rating-note="">{note}</p>}
          {!note && view.mine !== null && !asking && (
            <p className="mt-2 text-[12px] text-ink-3">
              {view.shared ? 'Lo ven los choferes de Larry\'s.' : 'Solo lo ves tú: este trabajo no es de Larry\'s.'}
            </p>
          )}
          {view.mine !== null && !asking && (
            <button type="button" onClick={() => void remove()} disabled={busy !== null} className="mt-1 text-[12px] font-semibold text-ink-3 underline underline-offset-2 touch-manipulation">
              {busy === 'remove' ? 'Quitando…' : 'Quitar mi rating'}
            </button>
          )}
        </div>
      )}
      {error && <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-[12px] text-rose-700">{error}</p>}
    </section>
  )
}
