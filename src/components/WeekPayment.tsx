'use client'

import { formatDecimalHours } from '@/lib/display'
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, BadgeCheck, Banknote, Camera, Check, Hourglass, Loader2, Pencil, Trash2, TrendingUp } from 'lucide-react'
import type { Company } from '@/lib/companies'
import type { PayPeriodSummary } from '@/lib/pay-periods'
import { formatKeyShort, hoursDecimal, money } from '@/lib/report-format'
import { getFloridaDateString } from '@/lib/utils'
import { weekPayStatus, type PaySummary, type WeekPayStatus } from '@/lib/week-payments'
import { capitalize, payFrequencyOf, periodWords, type PeriodWords } from '@/lib/pay-schedule'
import { PhotoPicker } from './fare/shared'
import { MAX_PAYMENT_PHOTOS, uploadProofs, weekProofs, type ProofPhoto } from './payment/pay-proofs'
import { ProofPhotos } from './payment/ProofPhotos'
import { SHEET_PHOTO_SIDE } from './payroll/sheet-photos'
import { OwedBanner, plural } from './OwedBanner'

// Pago de cada semana de pago: si la empresa ya pagó, cuánto, y la diferencia
// con lo que calcula la app. Regla de seguridad: una semana solo queda pagada
// con la foto de su talonario (o del depósito), que se ve en la semana pagada.

const inputClass = 'mt-0.5 w-full rounded-lg border border-ink/[0.16] bg-white px-3 py-2 text-ink focus:border-brand focus:outline-none'

async function send(url: string, method: string, body?: unknown): Promise<{ error: string | null; data?: unknown }> {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = await res.json()
    return json.success ? { error: null, data: json.data } : { error: json.error || 'No se pudo guardar' }
  } catch {
    return { error: 'Error de conexión' }
  }
}

function signedMoney(value: number): string {
  if (Math.abs(value) < 0.005) return money(0)
  return `${value > 0 ? '+' : '−'}${money(Math.abs(value))}`
}

function signedHours(value: number): string {
  if (Math.abs(value) < 0.005) return '0.00 h'
  // El talonario va en decimal: se deja así, con los minutos al lado
  return `${value > 0 ? '+' : '−'}${formatDecimalHours(Math.abs(value))}`
}

// ── Etiqueta de estado ────────────────────────────────────────────────────────

/** `words`: la frecuencia del periodo ("PAGADA" la semana o quincena, "PAGADO" el mes) */
export function PayStatusPill({ status, words = periodWords('weekly') }: { readonly status: WeekPayStatus; readonly words?: PeriodWords }) {
  const base = 'inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap'
  const paid = words.paid.toUpperCase()
  switch (status.state) {
    case 'paid':
      return <span className={`${base} border-emerald-300 bg-emerald-50 text-emerald-700`}><BadgeCheck className="h-2.5 w-2.5" />{paid}</span>
    case 'short':
      // Pagada, con menos de lo que calcula la app: es un dato, no algo por cobrar
      return <span className={`${base} border-ink/[0.16] bg-ink/[0.04] text-ink-2`}><BadgeCheck className="h-2.5 w-2.5" />{paid} −{money(status.owed)}</span>
    case 'over':
      return <span className={`${base} border-blue-300 bg-blue-50 text-blue-700`}><TrendingUp className="h-2.5 w-2.5" />+{money(status.difference)} DE MÁS</span>
    case 'owed':
      return <span className={`${base} border-amber-300 bg-amber-50 text-amber-800`}><Hourglass className="h-2.5 w-2.5" />POR COBRAR</span>
    default:
      return null
  }
}

// ── Formulario ────────────────────────────────────────────────────────────────

interface FormProps {
  readonly company: Company
  readonly period: PayPeriodSummary
  /** «Pagó otro monto»: el monto empieza vacío */
  readonly otherAmount?: boolean
  readonly onDone: (saved: boolean) => void
}

/** Las fotos del talonario de una semana pagada; null mientras se buscan */
function useWeekProofs(paymentId: string | null): readonly ProofPhoto[] | null {
  const [found, setFound] = useState<{ id: string; photos: readonly ProofPhoto[] } | null>(null)
  useEffect(() => {
    if (!paymentId) return
    let cancelled = false
    void weekProofs(paymentId).then(result => {
      if (!cancelled) setFound({ id: paymentId, photos: result.ok ? result.data : [] })
    })
    return () => { cancelled = true }
  }, [paymentId])
  if (!paymentId) return []
  return found?.id === paymentId ? found.photos : null
}

function PaymentForm({ company, period, otherAmount = false, onDone }: FormProps) {
  const today = getFloridaDateString()
  const payment = period.payment
  const [amount, setAmount] = useState(() => (payment ? payment.amount.toFixed(2) : otherAmount ? '' : period.totalPay.toFixed(2)))
  const [paidOn, setPaidOn] = useState(() => payment?.paidOn ?? today)
  const [hours, setHours] = useState(() => (payment?.hours == null ? '' : String(payment.hours)))
  const [netAmount, setNetAmount] = useState(() => (payment?.netAmount == null ? '' : String(payment.netAmount)))
  const [reference, setReference] = useState(payment?.reference ?? '')
  const [note, setNote] = useState(payment?.note ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // La foto del talonario: sin ella la semana no queda pagada
  const savedPhotos = useWeekProofs(payment?.id ?? null)
  const [photos, setPhotos] = useState<File[]>([])
  const uploaded = useRef(new Map<File, string>())
  const needsPhoto = photos.length === 0 && (savedPhotos?.length ?? 0) === 0

  const parsed = Number.parseFloat(amount)
  const preview = Number.isFinite(parsed)
    ? weekPayStatus({ ...period, payment: { id: '', weekStart: period.start, amount: parsed, netAmount: null, hours: hours ? Number.parseFloat(hours) : null, paidOn, reference: null, note: null } }, today)
    : null

  const handleSave = async () => {
    if (needsPhoto) return
    setSaving(true)
    setError(null)
    const proofIds = await uploadProofs(photos, 'week', company.id, uploaded.current)
    if (!proofIds.ok) {
      setSaving(false)
      setError(proofIds.error)
      return
    }
    const result = await send(`/api/companies/${company.id}/payments`, 'PUT', {
      weekStart: period.start,
      amount,
      paidOn,
      hours: hours.trim() || null,
      netAmount: netAmount.trim() || null,
      reference: reference.trim() || null,
      note: note.trim() || null,
      proofIds: proofIds.data,
    })
    setSaving(false)
    if (result.error) setError(result.error)
    else onDone(true)
  }

  return (
    <div className="space-y-3 rounded-xl border border-brand bg-white p-3 animate-fade-in">
      <div className="text-[13px] font-semibold text-ink">{payment ? `Corregir el pago de ${company.name}` : `Registrar el pago de ${company.name}`}</div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[11px] text-ink-2">
          Te pagaron (bruto)
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 mt-[1px] -translate-y-1/2 text-ink-2">$</span>
            <input type="number" inputMode="decimal" step="0.01" min="0" value={amount} onChange={e => setAmount(e.target.value)} className={`${inputClass} pl-6`} style={{ fontSize: '16px' }} />
          </div>
        </label>
        <label className="block text-[11px] text-ink-2">
          Fecha del pago
          <input type="date" value={paidOn} max={today} onChange={e => setPaidOn(e.target.value)} className={inputClass} style={{ fontSize: '16px' }} />
        </label>
      </div>
      <p className="-mt-1 text-[11px] text-ink-3">El total ganado del talonario, antes de impuestos. La app calcula {money(period.totalPay)}.</p>

      {/* Regla de seguridad: sin la foto la semana no queda pagada */}
      <div className="space-y-2" data-week-photos>
        <div className="text-[11px] text-ink-2">Foto del talonario o del depósito</div>
        {savedPhotos === null && <p className="flex items-center gap-2 text-[12px] text-ink-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Buscando la foto del talonario…</p>}
        {savedPhotos && savedPhotos.length > 0 && (
          <ProofPhotos photos={savedPhotos} label="Foto del talonario">
            {savedPhotos.length === 1 ? 'La foto que respalda este pago' : 'Las fotos que respaldan este pago'}
          </ProofPhotos>
        )}
        {savedPhotos && savedPhotos.length < MAX_PAYMENT_PHOTOS && (
          <PhotoPicker
            files={photos}
            max={MAX_PAYMENT_PHOTOS - savedPhotos.length}
            title="Tomar la foto del talonario"
            hint="El talonario, el cheque o el depósito"
            icon={<Camera className="h-5 w-5" />}
            camera
            compact={savedPhotos.length > 0}
            disabled={saving}
            cameraHint="Que se lea el monto y la fecha"
            maxSide={SHEET_PHOTO_SIDE}
            moreTitle="Tomar otra"
            onChange={setPhotos}
          />
        )}
        {needsPhoto && savedPhotos !== null && <p className="text-[12px] text-ink-2">Sin la foto no se guarda: es el respaldo del cobro.</p>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[11px] text-ink-2">
          Horas pagadas (opcional)
          <input type="number" inputMode="decimal" step="0.01" min="0" value={hours} onChange={e => setHours(e.target.value)} placeholder={hoursDecimal(period.totalSeconds)} className={inputClass} style={{ fontSize: '16px' }} />
        </label>
        <label className="block text-[11px] text-ink-2">
          Depositado (neto, opcional)
          <input type="number" inputMode="decimal" step="0.01" min="0" value={netAmount} onChange={e => setNetAmount(e.target.value)} placeholder="Después de impuestos" className={inputClass} style={{ fontSize: '16px' }} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-[11px] text-ink-2">
          # de cheque o depósito (opcional)
          <input type="text" value={reference} maxLength={60} onChange={e => setReference(e.target.value)} className={inputClass} style={{ fontSize: '16px' }} />
        </label>
        <label className="block text-[11px] text-ink-2">
          Nota (opcional)
          <input type="text" value={note} maxLength={300} onChange={e => setNote(e.target.value)} placeholder="Ej: faltó el lunes" className={inputClass} style={{ fontSize: '16px' }} />
        </label>
      </div>

      {preview && preview.state !== 'empty' && (
        <div className={`flex items-center justify-between rounded-lg px-3 py-2 text-[13px] ${preview.state === 'short' ? 'bg-red-50 text-red-800' : preview.state === 'over' ? 'bg-blue-50 text-blue-800' : 'bg-emerald-50 text-emerald-800'}`}>
          <span>Diferencia con la app</span>
          <span className="font-bold tabular-nums">{signedMoney(preview.difference)}</span>
        </div>
      )}
      {error && <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626]">{error}</div>}

      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => onDone(false)} className="rounded-xl bg-ink/[0.06] py-2.5 text-[14px] font-semibold text-ink hover:bg-ink/[0.12] touch-manipulation">
          Cancelar
        </button>
        <button type="button" data-guide="week-pay-save" onClick={handleSave} disabled={saving || needsPhoto || !Number.isFinite(parsed) || !paidOn} className="rounded-xl bg-brand py-2.5 text-[14px] font-semibold text-white disabled:opacity-50 touch-manipulation">
          {saving ? 'Guardando...' : 'Guardar pago'}
        </button>
      </div>
    </div>
  )
}

// ── Panel de pago de una semana ───────────────────────────────────────────────

interface PanelProps {
  readonly company: Company
  readonly period: PayPeriodSummary
  /** Se llama después de registrar, corregir o quitar el pago */
  readonly onChanged: () => void
}

const TONES = {
  paid: { box: 'border-emerald-200 bg-emerald-50/60', title: 'text-emerald-800', diff: 'text-emerald-700' },
  short: { box: 'border-red-200 bg-red-50/60', title: 'text-red-800', diff: 'text-red-700' },
  over: { box: 'border-blue-200 bg-blue-50/60', title: 'text-blue-800', diff: 'text-blue-700' },
}

export function WeekPaymentPanel({ company, period, onChanged }: PanelProps) {
  const today = getFloridaDateString()
  const status = weekPayStatus(period, today)
  const words = periodWords(payFrequencyOf(company, period.start))
  /** Abierto el formulario; 'other': «Pagó otro monto» */
  const [editing, setEditing] = useState<false | 'same' | 'other'>(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const photos = useWeekProofs(editing ? null : period.payment?.id ?? null)

  if (status.state === 'empty') return null

  const done = (saved: boolean) => {
    setEditing(false)
    if (saved) onChanged()
  }

  const remove = async () => {
    setBusy(true)
    setError(null)
    const result = await send(`/api/companies/${company.id}/payments?weekStart=${period.start}`, 'DELETE')
    setBusy(false)
    setConfirmDelete(false)
    if (result.error) setError(result.error)
    else onChanged()
  }

  if (editing) return <PaymentForm company={company} period={period} otherAmount={editing === 'other'} onDone={done} />

  const errorBox = error && <div className="mt-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626]">{error}</div>

  // Semana en curso: todavía no se cobra (pero se puede anotar un adelanto)
  if (status.state === 'in_progress') {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-ink/[0.2] px-3 py-2.5 text-[12px] text-ink-2">
        <span>{capitalize(words.the)} termina el {formatKeyShort(period.end)}; después podrás marcarl{words.noun === 'mes' ? 'o como pagado' : 'a como pagada'}.</span>
        <button type="button" data-guide="week-paid" onClick={() => setEditing('same')} className="flex-shrink-0 font-semibold text-ink underline underline-offset-2">Ya me pagaron</button>
      </div>
    )
  }

  // Terminada y sin pago registrado
  if (status.state === 'owed') {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
            <Banknote className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-amber-900">¿Ya te pagó {company.name} {words.current}?</div>
            <div className="text-[12px] text-amber-800">Según la app te corresponden <span className="font-bold">{money(status.expected)}</span>.</div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" data-guide="week-paid" onClick={() => setEditing('same')} className="flex items-center justify-center gap-1.5 rounded-xl bg-brand px-2 py-2.5 text-[13px] font-semibold text-white touch-manipulation">
            <Check className="h-4 w-4 flex-shrink-0" />
            {`Sí, ${money(status.expected)}`}
          </button>
          <button type="button" onClick={() => setEditing('other')} className="rounded-xl border border-amber-300 bg-white px-2 py-2.5 text-[13px] font-semibold text-ink touch-manipulation">
            Pagó otro monto
          </button>
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-[12px] text-amber-800"><Camera className="h-3.5 w-3.5 flex-shrink-0" />Hace falta la foto del talonario o del depósito.</p>
        {errorBox}
      </div>
    )
  }

  // Pagada: comparación con la app
  const payment = period.payment!
  const tone = TONES[status.state as 'paid' | 'short' | 'over']
  const paidWord = capitalize(words.paid)
  let title = `${paidWord} · coincide con la app`
  let message: string | null = null
  if (status.state === 'short') {
    title = `${paidWord} de menos · −${money(status.owed)}`
    message = `${company.name} pagó ${money(status.owed)} menos de lo que registraste. No se suma a lo que te deben; revisa el talonario si quieres reclamarlo.`
  } else if (status.state === 'over') {
    title = `${paidWord} de más · ${money(status.difference)}`
    message = `${company.name} pagó ${money(status.difference)} más de lo que calcula la app. Revisa si falta registrar algún turno.`
  } else if (Math.abs(status.difference) >= 0.01) {
    message = `Diferencia de ${signedMoney(status.difference)} por redondeo del talonario.`
  }

  return (
    <div className={`rounded-xl border p-3 ${tone.box}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className={`flex items-center gap-1.5 text-[14px] font-semibold ${tone.title}`}>
            {status.state === 'paid' ? <BadgeCheck className="h-4 w-4 flex-shrink-0" /> : <AlertTriangle className="h-4 w-4 flex-shrink-0" />}
            {title}
          </div>
          <div className="text-[12px] text-ink-2">
            {paidWord} el {formatKeyShort(payment.paidOn)}{payment.reference ? ` · # ${payment.reference}` : ''}
          </div>
        </div>
        <button type="button" onClick={() => setEditing('same')} aria-label="Corregir el pago" className="flex-shrink-0 rounded-lg p-1.5 text-ink-2 hover:bg-white/70 hover:text-ink">
          <Pencil className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-3 divide-x divide-ink/[0.1] rounded-lg bg-white/80 text-center">
        <div className="px-1.5 py-2">
          <div className="text-[10px] uppercase tracking-wide text-ink-3">Según la app</div>
          <div className="text-[14px] font-bold tabular-nums text-ink">{money(status.expected)}</div>
        </div>
        <div className="px-1.5 py-2">
          <div className="text-[10px] uppercase tracking-wide text-ink-3">Pagó</div>
          <div className="text-[14px] font-bold tabular-nums text-ink">{money(status.paid)}</div>
        </div>
        <div className="px-1.5 py-2">
          <div className="text-[10px] uppercase tracking-wide text-ink-3">Diferencia</div>
          <div className={`text-[14px] font-bold tabular-nums ${tone.diff}`}>{signedMoney(status.difference)}</div>
        </div>
      </div>

      {status.hoursDifference !== null && (
        <div className="mt-2 flex items-center justify-between rounded-lg bg-white/60 px-3 py-1.5 text-[12px] text-ink">
          <span>Horas: app {formatDecimalHours(period.totalSeconds / 3600, period.totalSeconds)} · talonario {formatDecimalHours(payment.hours ?? 0)}</span>
          <span className={`font-semibold tabular-nums ${Math.abs(status.hoursDifference) < 0.01 ? 'text-emerald-700' : tone.diff}`}>{signedHours(status.hoursDifference)}</span>
        </div>
      )}
      {message && <p className="mt-2 text-[12px] text-ink">{message}</p>}
      {payment.netAmount !== null && <p className="mt-1 text-[12px] text-ink-2">Depositado: {money(payment.netAmount)} (después de impuestos)</p>}
      {payment.note && <p className="mt-1 text-[12px] text-ink-2">Nota: {payment.note}</p>}
      {photos && photos.length > 0 && (
        <div className="mt-2">
          <ProofPhotos photos={photos} label="Foto del talonario">
            {photos.length === 1 ? 'La foto que respalda este pago' : 'Las fotos que respaldan este pago'}
          </ProofPhotos>
        </div>
      )}
      {photos && photos.length === 0 && (
        <p className="mt-2 flex items-center gap-1.5 text-[12px] font-semibold text-amber-800"><Camera className="h-3.5 w-3.5 flex-shrink-0" />Este pago no tiene foto: agrégala.</p>
      )}

      <div className="mt-2 flex justify-end">
        {confirmDelete ? (
          <div className="flex items-center gap-2 text-[12px]">
            <span className="text-ink-2">¿Quitar el pago y su foto? Vuelve a «por cobrar»</span>
            <button type="button" onClick={remove} disabled={busy} className="rounded-lg bg-[#dc2626] px-2.5 py-1 font-semibold text-white disabled:opacity-50">Quitar</button>
            <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-lg px-2 py-1 font-semibold text-ink-2 hover:bg-white/70">No</button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-semibold text-ink-2 hover:bg-white/70 hover:text-[#dc2626]">
            <Trash2 className="h-3.5 w-3.5" />
            Quitar pago
          </button>
        )}
      </div>
      {errorBox}
    </div>
  )
}

// ── Aviso en el panel: lo que falta cobrar ────────────────────────────────────

interface BannerProps {
  readonly company: Company
  readonly refreshTrigger?: number
  readonly onReview: () => void
}

export function PaymentsBanner({ company, refreshTrigger = 0, onReview }: BannerProps) {
  const [data, setData] = useState<PaySummary | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/companies/${company.id}/payments`)
      .then(res => res.json())
      .then(json => { if (!cancelled && json.success) setData(json.data) })
      .catch(() => { /* el aviso es opcional */ })
    return () => { cancelled = true }
  }, [company.id, refreshTrigger])

  if (!data || data.owedWeeks === 0 || data.owedTotal <= 0) return null

  return (
    <OwedBanner
      color={company.color}
      name={company.name}
      amount={money(data.owedTotal)}
      details={owedDetails(data, periodWords(payFrequencyOf(company, getFloridaDateString())))}
      onReview={onReview}
    />
  )
}

/**
 * Qué falta cobrar: trabajos (o periodos) sin ningún pago. Lo pagado de menos
 * no se cuenta aquí.
 */
export function owedDetails(data: PaySummary, words: PeriodWords): string[] {
  const parts: string[] = []
  if (data.byJob) {
    if (data.owedJobs > 0) parts.push(plural(data.owedJobs, 'trabajo sin cobrar', 'trabajos sin cobrar'))
  } else if (data.owedWeeks > 0) {
    parts.push(plural(data.owedWeeks, `${words.noun} sin cobrar`, `${words.plural} sin cobrar`))
  }
  // Con más de un periodo pendiente ayuda saber desde cuándo
  if (data.oldestOwed && data.owedWeeks > 1) parts.push(`desde el ${formatKeyShort(data.oldestOwed)}`)
  return parts
}
