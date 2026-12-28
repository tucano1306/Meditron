'use client'

import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Clock, HandCoins, Loader2, Trash2 } from 'lucide-react'
import { BottomSheet } from '../ui/BottomSheet'
import { TimeField } from '../TimeField'
import { formatCurrency, getFloridaDateComponents, getFloridaDateString } from '@/lib/utils'
import { formatHM, shownColor } from '@/lib/display'
import { addDaysToKey } from '@/lib/date-keys'
import { useDuty } from '@/hooks/useDuty'
import type { PayCompany } from '@/lib/pay-companies'
import type { PaymentJob } from '@/lib/payment-jobs'
import { PAY_ACCENT } from './shared'
import { dayWord } from './DayTotalPanel'

// Hoja para anotar el total de un día en una compañía de «Total del día»
// (como Lyft: cada viaje paga distinto y se anota lo que se hizo en el día).
// Un solo registro por día y compañía: si el día elegido ya tiene su total, se
// cambia ese. El total lleva las propinas dentro: si se escriben, se guardan
// aparte como propina (para verlas) y el pago es el resto. Las horas dicen
// cuánto salió por hora. Solo la compañía de la hoja: nada pasa a otra.

interface DayTotalSheetProps {
  readonly company: PayCompany
  /** El total de un día que ya está anotado; null: uno nuevo */
  readonly job: PaymentJob | null
  /** Día con que se abre uno nuevo (hoy si no se dice) */
  readonly initialDate?: string
  readonly onClose: () => void
  /** Se guardó o se borró: el texto del aviso y el total guardado */
  readonly onChanged: (text: string, job?: PaymentJob) => void
}

interface Draft {
  date: string
  total: string
  tips: string
  /** Horas escritas por el chofer; null: las que propone la app */
  start: string | null
  end: string | null
  notes: string
}

interface Hours { start: string; end: string }

type Reply = { ok: true; data: unknown } | { ok: false; status: number; error: string; data?: unknown }

/** Horas que se proponen sin ON DUTY ni otro día anotado */
const DEFAULT_HOURS = { start: '09:00', end: '17:00' }
const MAX_TOTAL = 100_000

const round2 = (n: number) => Math.round(n * 100) / 100

/** "HH:MM" en hora de Florida */
function hhmm(when: string | Date): string {
  const { hour, minute } = getFloridaDateComponents(new Date(when))
  return `${String(hour % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** Ese momento en "HH:MM", redondeado a 5 minutos para abajo */
function roundedHHMM(ms: number): string {
  return hhmm(new Date(Math.floor(ms / 300_000) * 300_000))
}

/** Un monto escrito: 0 si está vacío o no es un número válido */
function moneyOf(text: string): number {
  const n = Number(text.replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Segundos de `start` a `end` (si `end` es antes, termina al día siguiente, como al guardarlo) */
function secondsOf(start: string, end: string): number | null {
  const toMin = (t: string) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(t)
    return m ? Number(m[1]) * 60 + Number(m[2]) : null
  }
  const s = toMin(start)
  const e = toMin(end)
  if (s === null || e === null) return null
  const minutes = e > s ? e - s : e + 1440 - s
  return minutes * 60
}

function draftOf(job: PaymentJob): Draft {
  return {
    date: job.date,
    total: String(round2(job.amount + job.tip)),
    tips: job.tip > 0 ? String(job.tip) : '',
    start: hhmm(job.startTime),
    end: hhmm(job.endTime),
    notes: job.notes ?? '',
  }
}

async function send(url: string, method: string, body?: unknown): Promise<Reply> {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = await res.json()
    if (json.success) return { ok: true, data: json.data }
    return { ok: false, status: res.status, error: json.error || 'No se pudo guardar', data: json.data }
  } catch {
    return { ok: false, status: 0, error: 'Error de conexión' }
  }
}

/** Los totales de ese día en la compañía (normalmente uno o ninguno) */
async function dayEntries(companyId: string, date: string): Promise<PaymentJob[] | null> {
  try {
    const res = await fetch(`/api/payment/jobs?from=${date}&to=${date}&companyId=${encodeURIComponent(companyId)}`)
    const json = await res.json()
    return json.success ? (json.data.jobs as PaymentJob[]) : null
  } catch {
    return null
  }
}

/** El último día anotado en la compañía: sus horas se proponen para uno nuevo */
async function lastEntry(companyId: string): Promise<PaymentJob | null> {
  try {
    const res = await fetch(`/api/payment/jobs?companyId=${encodeURIComponent(companyId)}&limit=1`)
    const json = await res.json()
    return json.success ? ((json.data.jobs as PaymentJob[])[0] ?? null) : null
  } catch {
    return null
  }
}

export function DayTotalSheet({ company, job, initialDate, onClose, onChanged }: DayTotalSheetProps) {
  // Cuándo se abrió la hoja: hoy y la hora que se propone como salida
  const [openedAt] = useState(() => Date.now())
  const today = getFloridaDateString(new Date(openedAt))
  const [entry, setEntry] = useState<PaymentJob | null>(job)
  const [draft, setDraft] = useState<Draft>(() => job ? draftOf(job) : {
    date: initialDate ?? today, total: '', tips: '', start: null, end: null, notes: '',
  })
  /** El día que ya se revisó (si tenía su total); mientras no, no se guarda */
  const [checkedDate, setCheckedDate] = useState<string | null>(job?.date ?? null)
  /** Las horas del último día anotado en la compañía */
  const [lastHours, setLastHours] = useState<Hours | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const { state: duty } = useDuty(job === null)
  const set = (patch: Partial<Draft>) => { setError(null); setDraft(d => ({ ...d, ...patch })) }

  // Uno nuevo: si ese día ya tiene su total se cambia ese (no se anota otro)
  const newDate = entry ? null : draft.date
  useEffect(() => {
    if (!newDate) return
    let alive = true
    void (async () => {
      const found = await dayEntries(company.id, newDate)
      if (!alive) return
      const existing = found?.[0]
      if (existing) {
        setEntry(existing)
        setDraft(draftOf(existing))
        setNotice('Ese día ya tiene su total: lo cambias aquí')
      }
      setCheckedDate(newDate)
    })()
    return () => { alive = false }
  }, [company.id, newDate])
  const checking = entry === null && checkedDate !== draft.date

  // Horas que se proponen para uno nuevo: las del último día anotado en la compañía
  useEffect(() => {
    if (job !== null) return
    let alive = true
    void (async () => {
      const last = await lastEntry(company.id)
      if (alive && last) setLastHours({ start: hhmm(last.startTime), end: hhmm(last.endTime) })
    })()
    return () => { alive = false }
  }, [company.id, job])
  // …o, si hoy está ON DUTY, desde que empezó hasta ahora
  const dutySince = duty?.onDutySince ?? null
  const dutyToday = dutySince !== null && draft.date === today && getFloridaDateString(new Date(dutySince)) === today
  const nowHM = roundedHHMM(openedAt)
  let proposed: Hours = dutyToday ? { start: hhmm(dutySince), end: nowHM } : lastHours ?? DEFAULT_HOURS
  // Hoy, a mitad del horario de siempre: la salida propuesta es ahora (no una hora que no llegó)
  if (!dutyToday && draft.date === today && proposed.start < proposed.end && proposed.start < nowHM && nowHM < proposed.end) {
    proposed = { start: proposed.start, end: nowHM }
  }
  const start = draft.start ?? proposed.start
  const end = draft.end ?? proposed.end
  // Al tocar una hora quedan las dos como se ven (ya no cambian solas)
  const setHours = (patch: Partial<Hours>) => set({ start, end, ...patch })

  const paid = entry?.paymentStatus === 'paid'
  const locked = busy || paid
  const total = moneyOf(draft.total)
  const tips = moneyOf(draft.tips)
  const seconds = secondsOf(start, end)
  const perHour = seconds && total > 0 ? total / (seconds / 3600) : null

  const pickDate = (date: string) => {
    if (!date || date === draft.date) return
    setNotice(null)
    // Al cambiar el día de uno nuevo que había caído en un día ya anotado, se empieza en blanco
    if (entry && job === null) {
      setEntry(null)
      setDraft(d => ({ ...d, date, total: '', tips: '', start: null, end: null, notes: '' }))
      return
    }
    set({ date })
  }

  const save = async () => {
    if (locked || checking) return
    if (total <= 0) { setError('Escribe cuánto hiciste ese día'); return }
    if (total > MAX_TOTAL) { setError('Revisa el total: es demasiado alto'); return }
    if (tips >= total) { setError('Las propinas van dentro del total: el total tiene que ser mayor'); return }
    if (seconds === null) { setError('Revisa las horas'); return }
    setBusy(true)
    setError(null)
    const body = {
      date: draft.date,
      start,
      end,
      amount: round2(total - tips),
      tip: tips > 0 ? round2(tips) : null,
      notes: draft.notes.trim() || null,
    }
    const reply = entry
      ? await send(`/api/payment/jobs/${entry.id}`, 'PATCH', body)
      : await send('/api/payment/jobs', 'POST', { ...body, companyId: company.id, paymentMethod: company.paymentMethod ?? null })
    setBusy(false)
    if (reply.ok) {
      const saved = reply.data as PaymentJob
      onChanged(`Total de ${dayWord(draft.date, today)} guardado: ${formatCurrency(total)}`, saved)
      return
    }
    // Ya había uno ese día (lo anotaron en otra pantalla): se abre ese para cambiarlo
    const existingId = (reply.data as { existingId?: string } | undefined)?.existingId
    if (reply.status === 409 && existingId) {
      const found = await dayEntries(company.id, draft.date)
      const existing = found?.find(j => j.id === existingId)
      if (existing) {
        setEntry(existing)
        setDraft(draftOf(existing))
        setNotice('Ese día ya tenía su total: lo cambias aquí')
        return
      }
    }
    setError(reply.error)
  }

  const remove = async () => {
    if (!entry || locked) return
    setBusy(true)
    const reply = await send(`/api/payment/jobs/${entry.id}`, 'DELETE')
    setBusy(false)
    if (!reply.ok) {
      setConfirmDelete(false)
      setError(reply.error)
      return
    }
    onChanged(`Se borró el total de ${dayWord(entry.date, today)}`)
  }

  const yesterday = addDaysToKey(today, -1)
  const chip = (active: boolean) => `rounded-full px-3.5 py-2 text-[13px] font-semibold transition-colors touch-manipulation ${active ? 'text-white shadow-sm' : 'bg-ink/[0.06] text-ink hover:bg-ink/[0.1]'}`
  const inputBase = 'w-full rounded-xl border border-ink/[0.16] bg-white text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none disabled:bg-ink/[0.03]'

  const footer = confirmDelete ? (
    <div className="flex w-full flex-col gap-2">
      <p className="text-center text-[13px] text-ink">{`¿Borrar el total de ${dayWord(entry?.date ?? draft.date, today)}?`}</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => setConfirmDelete(false)} disabled={busy} className="flex-1 rounded-xl bg-ink/[0.06] py-3 text-[14px] font-semibold text-ink touch-manipulation">
          No
        </button>
        <button type="button" onClick={() => { void remove() }} disabled={busy} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#dc2626] py-3 text-[14px] font-semibold text-white disabled:opacity-60 touch-manipulation">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          Sí, borrar
        </button>
      </div>
    </div>
  ) : (
    <>
      {entry && !paid && (
        <button
          type="button"
          onClick={() => setConfirmDelete(true)}
          disabled={busy}
          aria-label="Borrar este total"
          className="flex items-center justify-center rounded-xl bg-ink/[0.06] px-4 text-ink-2 hover:bg-ink/[0.1] disabled:opacity-60 touch-manipulation"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}
      <button
        type="button"
        data-day-total="save"
        onClick={() => { void save() }}
        disabled={locked || checking}
        className="flex flex-1 items-center justify-center gap-2 rounded-xl py-3.5 text-[15px] font-semibold text-white shadow-sm transition-opacity disabled:opacity-60 touch-manipulation active:scale-[0.99]"
        style={{ backgroundColor: PAY_ACCENT }}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
        {entry ? 'Guardar cambios' : 'Guardar el total'}
      </button>
    </>
  )

  return (
    <BottomSheet title={entry ? 'Cambiar el total del día' : 'Total del día'} subtitle={company.name} onClose={onClose} locked={busy} footer={footer}>
      <div className="space-y-5" data-day-total-sheet>
        <div className="flex items-center gap-2 text-[12px] text-ink-2">
          <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(company.color) }} />
          <span>{`Solo en ${company.name}: no se mezcla con otras compañías.`}</span>
        </div>

        {/* Qué día */}
        <div>
          <div className="text-[12px] font-semibold text-ink">Día</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <button type="button" disabled={locked} onClick={() => pickDate(today)} className={chip(draft.date === today)} style={draft.date === today ? { backgroundColor: PAY_ACCENT } : undefined}>
              Hoy
            </button>
            <button type="button" disabled={locked} onClick={() => pickDate(yesterday)} className={chip(draft.date === yesterday)} style={draft.date === yesterday ? { backgroundColor: PAY_ACCENT } : undefined}>
              Ayer
            </button>
            <input
              type="date"
              aria-label="Otro día"
              value={draft.date}
              max={today}
              disabled={locked}
              onChange={e => pickDate(e.target.value)}
              className={`${inputBase} min-w-0 flex-1 px-3 py-2`}
              style={{ fontSize: '16px' }}
            />
          </div>
        </div>

        {notice && (
          <p className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-[13px] text-sky-900" data-day-total-notice>
            <HandCoins className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <span>{notice}</span>
          </p>
        )}
        {paid && (
          <p className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-950" data-day-total-paid>
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <span>Ya está cobrado con la foto del reporte. Para cambiarlo, primero pásalo a por cobrar en Cobros.</span>
          </p>
        )}

        {/* El total del día */}
        <label className="block">
          <span className="block text-[12px] font-semibold text-ink">¿Cuánto hiciste?</span>
          <span className="block text-[11px] text-ink-2">El total que te dice la app al final del día, con las propinas</span>
          <span className="relative mt-1.5 block">
            <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[22px] font-bold text-ink-3">$</span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={draft.total}
              disabled={locked}
              onChange={e => set({ total: e.target.value })}
              placeholder="0.00"
              data-day-total="total"
              className={`${inputBase} py-3 pl-9 pr-3 text-[28px] font-extrabold tabular-nums`}
              style={{ fontSize: '28px' }}
            />
          </span>
        </label>

        <label className="block">
          <span className="block text-[12px] font-semibold text-ink">De eso, propinas <span className="font-normal text-ink-3">(opcional)</span></span>
          <span className="relative mt-1.5 block">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3">$</span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={draft.tips}
              disabled={locked}
              onChange={e => set({ tips: e.target.value })}
              placeholder="0.00"
              data-day-total="tips"
              className={`${inputBase} py-2.5 pl-7 pr-3 font-bold tabular-nums`}
              style={{ fontSize: '16px' }}
            />
          </span>
          {tips > 0 && total > tips && (
            <span className="mt-1 block text-[11px] text-ink-2">Viajes {formatCurrency(round2(total - tips))} + propinas {formatCurrency(tips)}</span>
          )}
        </label>

        {/* Horas: para saber cuánto salió por hora */}
        <div>
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-ink"><Clock className="h-3.5 w-3.5" />Horas que trabajaste</div>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <div>
              <span className="block text-[11px] text-ink-2">Empezaste</span>
              <TimeField
                value={start}
                title="Empezaste"
                onChange={value => setHours({ start: value })}
                className={`${inputBase} mt-1 px-3 py-2.5 text-[15px] ${locked ? 'pointer-events-none opacity-60' : ''}`}
              />
            </div>
            <div>
              <span className="block text-[11px] text-ink-2">Terminaste</span>
              <TimeField
                value={end}
                title="Terminaste"
                onChange={value => setHours({ end: value })}
                className={`${inputBase} mt-1 px-3 py-2.5 text-[15px] ${locked ? 'pointer-events-none opacity-60' : ''}`}
              />
            </div>
          </div>
          {seconds !== null && (
            <p className="mt-1.5 text-[12px] tabular-nums text-ink-2" data-day-total="rate">
              {formatHM(seconds)}{perHour !== null ? ` · ${formatCurrency(round2(perHour))}/h` : ''}
            </p>
          )}
        </div>

        <label className="block">
          <span className="block text-[12px] font-semibold text-ink">Notas <span className="font-normal text-ink-3">(opcional)</span></span>
          <textarea
            value={draft.notes}
            disabled={locked}
            maxLength={500}
            rows={2}
            onChange={e => set({ notes: e.target.value })}
            placeholder="Viajes, bonos, millas…"
            className={`${inputBase} mt-1.5 resize-none px-3 py-2.5`}
            style={{ fontSize: '16px' }}
          />
        </label>

        {error && <p className="rounded-xl border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626]" role="alert">{error}</p>}
      </div>
    </BottomSheet>
  )
}
