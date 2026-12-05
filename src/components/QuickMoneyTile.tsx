'use client'

import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Check, Loader2 } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { ConfettiBurst } from './payment/TipBadge'

// Casilla de dinero que se toca, se escribe y se guarda sola (propina, tolls…).
// Sirve en Por Pago y en Por Hora.

export type SaveState = 'saving' | 'saved' | 'error'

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

interface QuickSaveOptions<K extends string, T> {
  /** Lo guardado en el servidor para cada casilla */
  readonly server: Readonly<Record<K, number>>
  /** Guarda una casilla; devuelve lo que quedó */
  readonly send: (key: K, value: number) => Promise<T>
  readonly onSaved: (result: T, key: K, value: number) => void
  /** La casilla que festeja al guardarse con algo (la propina) */
  readonly cheerKey?: K
}

/**
 * Guardado de casillas que se escriben solas: uno a la vez y en orden (así no
 * se pisan dos cambios del mismo trabajo), mostrando lo escrito mientras se
 * guarda, "Guardando… / Guardado" y los papelitos de la propina.
 */
export function useQuickSave<K extends string, T>({ server, send, onSaved, cheerKey }: QuickSaveOptions<K, T>) {
  const [states, setStates] = useState<Partial<Record<K, SaveState>>>({})
  /** Lo escrito que todavía no confirma el servidor */
  const [optimistic, setOptimistic] = useState<Partial<Record<K, number>>>({})
  const [bursts, setBursts] = useState<Partial<Record<K, number>>>({})
  const [error, setError] = useState<string | null>(null)
  const serverRef = useRef(server)
  useEffect(() => { serverRef.current = server })
  const chain = useRef<Promise<void>>(Promise.resolve())
  const wanted = useRef<Partial<Record<K, number>>>({})

  // "Guardado" se ve un momento y se va
  useEffect(() => {
    if (!Object.values(states).includes('saved')) return
    const id = setTimeout(() => setStates(s => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== 'saved')) as Partial<Record<K, SaveState>>), SAVED_BADGE_MS)
    return () => clearTimeout(id)
  }, [states])

  /** Corre después de lo que se esté guardando */
  const enqueue = (task: () => Promise<void>) => {
    chain.current = chain.current.then(task, task)
  }

  const save = (key: K, value: number) => {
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
        const result = await send(key, target)
        serverRef.current = { ...serverRef.current, [key]: target }
        onSaved(result, key, target)
        setStates(s => ({ ...s, [key]: 'saved' }))
        if (key === cheerKey && target > 0) setBursts(b => ({ ...b, [key]: (b[key] ?? 0) + 1 }))
      } catch (err) {
        setStates(s => ({ ...s, [key]: 'error' }))
        setError(err instanceof Error ? err.message : 'Error de conexión')
      } finally {
        // Si escribió otra cosa mientras se guardaba, se muestra esa
        if (wanted.current[key] === undefined) clear()
      }
    })
  }

  return {
    valueOf: (key: K) => optimistic[key] ?? server[key],
    stateOf: (key: K) => states[key],
    burstOf: (key: K) => bursts[key] ?? 0,
    busy: Object.values(states).includes('saving'),
    error,
    setError,
    save,
    enqueue,
  }
}

interface QuickMoneyTileProps {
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

export function QuickMoneyTile({ label, value, state, readOnly, cheer, burst, onCommit }: QuickMoneyTileProps) {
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
