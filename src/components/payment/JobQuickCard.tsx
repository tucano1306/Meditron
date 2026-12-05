'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Check, Loader2, Lock, RotateCcw } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { formatKeyLong, formatTime12 } from '@/lib/report-format'
import { JOB_EXTRAS, type JobExtraKey, type PaymentJob } from '@/lib/payment-jobs'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { floridaDateKey } from './data'
import { JobStatusPill } from './JobStatus'
import { ConfettiBurst } from './TipBadge'

// Lo que el chofer anota al terminar el viaje: la propina en cash, tolls,
// parking y misceláneos. Se tocan, se escriben y se guardan solos. Con
// "Cerrar trabajo" queda terminado (y se puede reabrir).

type QuickKey = 'tip' | JobExtraKey
type SaveState = 'saving' | 'saved' | 'error'

/** Espera tras la última tecla antes de guardar */
const AUTOSAVE_MS = 900
const SAVED_BADGE_MS = 1600
const MAX_MONEY = 100000
/** Lo que se deja escribir: números con hasta 2 decimales (punto o coma) */
const MONEY_TYPING = /^\d{0,6}(?:[.,]\d{0,2})?$/

function parseMoney(text: string): number | null {
  const clean = text.trim().replace(',', '.')
  if (clean === '' || clean === '.') return 0
  const n = Number(clean)
  if (!Number.isFinite(n) || n < 0 || n > MAX_MONEY) return null
  return Math.round(n * 100) / 100
}

const moneyText = (value: number) => (value > 0 ? String(value) : '')

interface QuickTileProps {
  readonly label: string
  readonly value: number
  readonly state: SaveState | undefined
  readonly readOnly: boolean
  /** Propina: en verde cuando hay */
  readonly cheer: boolean
  /** Cambia para lanzar los papelitos */
  readonly burst: number
  readonly onCommit: (value: number) => void
}

function QuickTile({ label, value, state, readOnly, cheer, burst, onCommit }: QuickTileProps) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const committed = useRef<number | null>(null)

  const commit = (raw: string) => {
    const amount = parseMoney(raw)
    if (amount === null || amount === committed.current) return
    committed.current = amount
    onCommit(amount)
  }

  // Se guarda solo cuando deja de escribir
  useEffect(() => {
    if (!editing) return
    const id = setTimeout(() => commit(text), AUTOSAVE_MS)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al escribir
  }, [text, editing])

  const start = () => {
    committed.current = value
    setText(moneyText(value))
    setEditing(true)
  }
  const stop = () => {
    commit(text)
    setEditing(false)
  }

  const highlighted = cheer && value > 0
  const tappable = !editing && !readOnly
  // Un solo marco para los dos estados (tocar / escribir): así el festejo no se repite
  const frame = `relative flex min-h-[76px] flex-col justify-between gap-1 rounded-xl border px-3 py-2.5 transition-colors ${
    editing ? 'border-[#37352f] bg-white ring-2 ring-[rgba(55,53,47,0.08)]'
      : highlighted ? 'border-emerald-200 bg-emerald-50'
      : 'border-[rgba(55,53,47,0.12)] bg-white'
  } ${tappable ? 'hover:border-[rgba(55,53,47,0.3)]' : ''}`

  return (
    <div className={frame}>
      <span className={`truncate text-[11px] font-semibold uppercase tracking-wide ${highlighted ? 'text-emerald-700' : 'text-[#787774]'}`}>
        {highlighted && <span className="mr-1 inline-block animate-tip-party" aria-hidden>🎉</span>}
        {label}
      </span>
      {editing ? (
        <div className="flex h-7 items-center gap-0.5">
          <span className="text-[18px] font-bold text-[#9b9a97]">$</span>
          <input
            autoFocus
            type="text"
            inputMode="decimal"
            enterKeyHint="done"
            value={text}
            placeholder="0.00"
            aria-label={label}
            onChange={e => { if (MONEY_TYPING.test(e.target.value)) setText(e.target.value) }}
            onBlur={stop}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
            className="w-full min-w-0 bg-transparent font-bold tabular-nums text-[#37352f] outline-none placeholder:text-[#d3d3d0]"
            style={{ fontSize: '20px' }}
          />
        </div>
      ) : (
        <span className={`flex h-7 items-center text-[20px] font-bold leading-none tabular-nums ${highlighted ? 'text-emerald-700' : value > 0 ? 'text-[#37352f]' : 'text-[#b4b4b0]'}`}>
          {formatCurrency(value)}
        </span>
      )}
      <span className="flex h-4 items-center gap-1 text-[11px]">
        {state === 'saving' && <><Loader2 className="h-3 w-3 animate-spin text-[#9b9a97]" /><span className="text-[#9b9a97]">Guardando…</span></>}
        {state === 'saved' && <><Check className="h-3 w-3 text-emerald-600" /><span className="text-emerald-700">Guardado</span></>}
        {state === 'error' && <><AlertCircle className="h-3 w-3 text-red-500" /><span className="text-red-600">No se guardó</span></>}
        {!state && tappable && value === 0 && <span className="text-[#9b9a97]">Toca para anotar</span>}
      </span>
      {tappable && (
        <button type="button" onClick={start} aria-label={`Anotar ${label}`} className="absolute inset-0 rounded-xl touch-manipulation" />
      )}
      {burst > 0 && <ConfettiBurst key={burst} spread={1.6} delay={0} />}
    </div>
  )
}

interface JobQuickCardProps {
  readonly job: PaymentJob
  readonly tipLabel: string
  /** Tolls, parking y misceláneos del trabajo (en las de % del viaje vienen de la tarifa) */
  readonly extras: Readonly<Record<JobExtraKey, number>>
  /** Se guardó algo: el trabajo como quedó y el aviso para la lista */
  readonly onSaved: (job: PaymentJob, message: string) => void
}

export function JobQuickCard({ job, tipLabel, extras, onSaved }: JobQuickCardProps) {
  const profile = useProfile()
  const drives = !profile || offersDrivingTools(profile.workType)
  const closed = job.closedAt !== null
  const [states, setStates] = useState<Partial<Record<QuickKey, SaveState>>>({})
  /** Lo escrito que todavía no confirma el servidor */
  const [optimistic, setOptimistic] = useState<Partial<Record<QuickKey, number>>>({})
  const [bursts, setBursts] = useState<Partial<Record<QuickKey, number>>>({})
  const [closing, setClosing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const server: Record<QuickKey, number> = { tip: job.tip, ...extras }
  const serverRef = useRef(server)
  useEffect(() => { serverRef.current = server })
  // Un guardado a la vez (y en orden): así no se pisan dos cambios del mismo trabajo
  const chain = useRef<Promise<void>>(Promise.resolve())
  const wanted = useRef<Partial<Record<QuickKey, number>>>({})

  // "Guardado" se ve un momento y se va
  useEffect(() => {
    if (!Object.values(states).includes('saved')) return
    const id = setTimeout(() => setStates(s => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== 'saved'))), SAVED_BADGE_MS)
    return () => clearTimeout(id)
  }, [states])

  const patch = async (body: Record<string, unknown>): Promise<PaymentJob> => {
    const res = await fetch(`/api/payment/jobs/${encodeURIComponent(job.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) throw new Error(json?.error || 'No se pudo guardar')
    return json.data as PaymentJob
  }

  const enqueue = (task: () => Promise<void>) => {
    chain.current = chain.current.then(task, task)
  }

  const save = (key: QuickKey, label: string, value: number) => {
    wanted.current[key] = value
    setOptimistic(o => ({ ...o, [key]: value }))
    setError(null)
    enqueue(async () => {
      const target = wanted.current[key]
      if (target === undefined) return
      delete wanted.current[key]
      const clear = () => setOptimistic(o => {
        const rest = { ...o }
        delete rest[key]
        return rest
      })
      if (target === serverRef.current[key]) {
        clear()
        return
      }
      setStates(s => ({ ...s, [key]: 'saving' }))
      try {
        const updated = await patch({ [key]: target })
        serverRef.current = { ...serverRef.current, [key]: target }
        onSaved(updated, target > 0 ? `${label}: ${formatCurrency(target)} guardado` : `${label} quitado`)
        setStates(s => ({ ...s, [key]: 'saved' }))
        if (key === 'tip' && target > 0) setBursts(b => ({ ...b, tip: (b.tip ?? 0) + 1 }))
      } catch (err) {
        setStates(s => ({ ...s, [key]: 'error' }))
        setError(err instanceof Error ? err.message : 'Error de conexión')
      } finally {
        // Si escribió otra cosa mientras se guardaba, se muestra esa
        if (wanted.current[key] === undefined) clear()
      }
    })
  }

  const setClosed = (next: boolean) => {
    setClosing(true)
    setError(null)
    // Después de lo que esté guardándose
    enqueue(async () => {
      try {
        const updated = await patch({ closed: next })
        onSaved(updated, next ? 'Trabajo cerrado' : 'Trabajo reabierto')
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error de conexión')
      } finally {
        setClosing(false)
      }
    })
  }

  const valueOf = (key: QuickKey) => optimistic[key] ?? server[key]
  const tiles = [
    { key: 'tip' as QuickKey, label: tipLabel },
    // Tolls y parking son de choferes; si ya tiene algo, se ve igual
    ...JOB_EXTRAS.filter(e => drives || extras[e.key] > 0),
  ].filter(tile => !closed || valueOf(tile.key) > 0) // Cerrado: solo lo que se anotó
  const busy = Object.values(states).includes('saving')

  return (
    <div className={`rounded-xl border p-4 ${closed ? 'border-[rgba(55,53,47,0.14)] bg-[rgba(55,53,47,0.03)]' : 'border-emerald-200 bg-emerald-50/40'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <JobStatusPill closed={closed} />
        {closed && job.closedAt && (
          <span className="text-[12px] text-[#787774]">
            Cerrado el {formatKeyLong(floridaDateKey(job.closedAt)).toLowerCase()} · {formatTime12(job.closedAt)}
          </span>
        )}
      </div>
      <p className="mt-2 text-[12px] text-[#787774]">
        {!closed ? 'Toca para anotar; se guarda solo.' : tiles.length > 0 ? 'Lo anotado en el viaje:' : 'Sin propina ni gastos del viaje anotados.'}
      </p>

      {tiles.length > 0 && (
      <div className={`mt-2 grid gap-2 ${tiles.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
        {tiles.map(tile => (
          <QuickTile
            key={tile.key}
            label={tile.label}
            value={valueOf(tile.key)}
            state={states[tile.key]}
            readOnly={closed}
            cheer={tile.key === 'tip'}
            burst={bursts[tile.key] ?? 0}
            onCommit={value => save(tile.key, tile.label, value)}
          />
        ))}
      </div>
      )}

      {error && <p className="mt-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#dc2626]">{error}</p>}

      {closed ? (
        <button
          type="button"
          onClick={() => setClosed(false)}
          disabled={closing}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-semibold text-[#787774] hover:bg-[rgba(55,53,47,0.06)] hover:text-[#37352f] disabled:opacity-60 touch-manipulation"
        >
          {closing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
          Reabrir
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setClosed(true)}
          disabled={closing}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#191919] py-3 text-[14px] font-semibold text-white transition-colors hover:bg-black disabled:opacity-60 touch-manipulation"
        >
          {closing || busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
          Cerrar trabajo
        </button>
      )}
    </div>
  )
}
