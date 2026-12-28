'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import {
  Archive, ArchiveRestore, ArrowLeft, Briefcase, Building2, CalendarDays, Check, ChevronRight, Gauge, HandCoins, Loader2, Percent, Plus, Route, Shuffle, SquareParking, Timer, Trash2, X,
} from 'lucide-react'
import { defaultFareSettings, type FareSettings } from '@/lib/fare-share'
import { FareSetup, fareSettingsValid } from '../fare/FareSetup'
import { COMPANY_COLORS, getPayPeriod } from '@/lib/companies'
import { formatRange, shownColor, withAlpha } from '@/lib/display'
import { frequencyAt, periodWords, scheduledPeriod, type ScheduleOwner } from '@/lib/pay-schedule'
import { PayScheduleField, sameScheduleDraft, scheduleBody, scheduleDraftOf, type ScheduleDraft } from '../PayScheduleField'
import { formatCurrency, getFloridaDateString } from '@/lib/utils'
import { PAYMENT_METHODS, type PaymentMethod } from '@/lib/payment-jobs'
import { PAY_COMPANY_TYPES, countLabel, describePay, hasRate, shortMoney, type PayCompany, type PayCompanyType } from '@/lib/pay-companies'
import { useProfile } from '@/hooks/useProfile'
import { offersDrivingTools, workProfileOf } from '@/lib/work-profiles'
import { METHOD_ICONS, PAY_ACCENT } from './shared'
import { AutoSaveBar } from '../ui/AutoSaveBar'
import { DeleteCompanyPanel } from './DeleteCompany'
import { usePublishExit, useSaveOnExit } from '@/hooks/useSaveOnExit'
import { changedParts, savedMessage, type ChangeField, type ExitState } from '@/lib/auto-save'

// Hoja para crear y configurar las compañías del modo "Por pago": quién te
// paga, cuánto (por día, por trabajo, variable, el total de cada día o un % del
// viaje) y cuándo.

interface PayCompanyManagerProps {
  readonly companies: PayCompany[]
  /** Abre directamente el formulario de una compañía nueva */
  readonly startCreating?: boolean
  /** Abre directamente la configuración de esta compañía */
  readonly editId?: string
  readonly onClose: () => void
  /** Se creó o cambió una compañía; `created` es la nueva */
  readonly onChanged: (message: string, created?: PayCompany) => void
}

type View = { mode: 'list' } | { mode: 'create' } | { mode: 'edit'; id: string }

interface Draft {
  name: string
  color: string
  payType: PayCompanyType
  rate: string
  paysLater: boolean
  paymentMethod: PaymentMethod | ''
  trackTrip: boolean
  tripMeter: boolean
  /** Parking fijo por trabajo ('' = te devuelve lo que gastaste) */
  parkingAllowance: string
  /** Cronómetro para cada trabajo (apagado: se anotan a mano) */
  timerEnabled: boolean
  /** Paga un % de cada viaje: tu caso y los porcentajes */
  fare: FareSettings
  /** Cada cuánto paga (solo si paga después) */
  schedule: ScheduleDraft
}

/** Compañía nueva: sin fecha fija de pago */
const NEW_OWNER = { paySchedules: [] }

const TYPE_ICONS: Record<PayCompanyType, React.ReactNode> = {
  per_day: <CalendarDays className="h-4 w-4" />,
  per_job: <Briefcase className="h-4 w-4" />,
  variable: <Shuffle className="h-4 w-4" />,
  daily_total: <HandCoins className="h-4 w-4" />,
  fare_share: <Percent className="h-4 w-4" />,
}

const inputClass = 'mt-1 w-full rounded-lg border border-ink/[0.16] bg-white px-3 py-2.5 text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none'
const labelClass = 'block text-[12px] font-semibold text-ink'

function draftOf(company?: PayCompany): Draft {
  return {
    schedule: scheduleDraftOf(company ?? NEW_OWNER, getFloridaDateString()),
    name: company?.name ?? '',
    color: company?.color ?? PAY_ACCENT,
    payType: company?.payType ?? 'per_day',
    rate: company?.rate ? String(company.rate) : '',
    paysLater: company?.paysLater ?? true,
    paymentMethod: company?.paymentMethod ?? '',
    trackTrip: company?.trackTrip ?? false,
    tripMeter: company?.tripMeter ?? false,
    parkingAllowance: company?.parkingAllowance ? String(company.parkingAllowance) : '',
    timerEnabled: company?.timerEnabled ?? true,
    fare: company?.fare ?? defaultFareSettings(),
  }
}

function rateOf(draft: Draft): number {
  const n = Number.parseFloat(draft.rate)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/** Qué hace el parking fijo: en las de % del viaje cuenta en lo que te toca, en Cobros y en el reporte */
function ParkingHelp({ amount, fareShare }: { readonly amount: number; readonly fareShare: boolean }) {
  const paid = <>En cada trabajo con parking te paga <b className="text-ink">{formatCurrency(amount)}</b>, o lo que pagaste si fue más.</>
  if (fareShare) {
    return <>{paid} En la tarifa anota lo que pagaste: lo que te toca, Cobros y la revisión del reporte cuentan el mínimo.</>
  }
  return <>{paid} Anota en Parking lo que pagaste: si es menos, las Cuentas de la semana del Resumen te dicen cuánto te sobra.</>
}

/** El parking fijo escrito: null si está vacío; NaN si no es un monto válido */
function parkingOf(draft: Draft): number | null {
  if (!draft.parkingAllowance.trim()) return null
  const n = Number(draft.parkingAllowance.replace(',', '.'))
  return Number.isFinite(n) && n > 0 && n <= 1000 ? Math.round(n * 100) / 100 : Number.NaN
}

async function sendJson(url: string, method: string, body?: unknown): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = await res.json()
    return json.success ? { ok: true, data: json.data } : { ok: false, error: json.error || 'No se pudo guardar' }
  } catch {
    return { ok: false, error: 'Error de conexión' }
  }
}

/** Lo que va a pasar con esta configuración, en una frase */
function Preview({ draft }: { readonly draft: Draft }) {
  const name = draft.name.trim() || 'esta compañía'
  const rate = rateOf(draft)
  // Regla de seguridad: todo nace por cobrar y se cobra con la foto del reporte de pago
  const state = 'por cobrar'
  let text: React.ReactNode
  if (draft.payType === 'per_day') {
    text = rate > 0
      ? <>Cada día que trabajes con <b>{name}</b> se anotan <b>{shortMoney(rate)}</b> {state}, aunque hagas varios registros ese día. Verás cuánto te sale por hora.</>
      : <>Escribe cuánto te paga {name} por día.</>
  } else if (draft.payType === 'per_job') {
    text = rate > 0
      ? <>Cada trabajo con <b>{name}</b> se anota con <b>{shortMoney(rate)}</b> {state}. Si uno paga distinto, lo cambias al guardarlo.</>
      : <>Escribe cuánto te paga {name} por trabajo.</>
  } else if (draft.payType === 'fare_share') {
    if (draft.fare.role === 'owner') {
      const driverPart = draft.fare.companyPaysExtras ? ' y lo que le pagas tú a tu chofer' : ' y lo que le toca a tu chofer'
      text = <>Subes la captura de cada viaje de <b>{name}</b> y la app calcula lo que te pagan a ti{draft.fare.hasDriver ? driverPart : ''}. Cuando llegue el reporte de pago, lo subes y compara lo pagado con lo esperado.</>
    } else if (draft.fare.role === 'hired') {
      text = draft.fare.companyPaysExtras
        ? <>Subes la captura de cada viaje de <b>{name}</b> y la app calcula lo que te toca: cuánto te paga el dueño del vehículo y cuánto {name} directo. Cuando te paguen, subes el reporte de pago y compara lo pagado con lo esperado.</>
        : <>Subes la captura de cada viaje de <b>{name}</b> y la app calcula lo que te toca con los % que te paga el dueño del vehículo. Cuando te pague, subes el reporte de pago y compara lo pagado con lo esperado.</>
    } else {
      text = <>Subes la captura de cada viaje de <b>{name}</b> y la app calcula tu %. Cuando llegue el reporte de pago, lo subes y compara lo pagado con lo esperado.</>
    }
  } else if (draft.payType === 'daily_total') {
    text = <>Al terminar cada día con <b>{name}</b> anotas cuánto hiciste en total (lo que dice su app), y si quieres las propinas y las horas. La app suma la semana, te da el promedio por día y lo que te deben. Se guarda {state}.</>
  } else {
    text = <>Al terminar cada trabajo con <b>{name}</b> escribes cuánto te pagó. Se guardan {state}.</>
  }
  return (
    <div className="flex gap-2.5 rounded-xl border px-3 py-2.5 text-[12px] leading-relaxed text-ink" style={{ borderColor: withAlpha(draft.color, 1 / 3), backgroundColor: withAlpha(draft.color, 0.05) }}>
      <span className="mt-1 h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(draft.color) }} />
      <span>{text}</span>
    </div>
  )
}

function CompanyFields({ draft, onChange, autoFocus, owner }: {
  readonly draft: Draft
  readonly onChange: (draft: Draft) => void
  readonly autoFocus: boolean
  /** La compañía como está guardada (o una nueva) */
  readonly owner: ScheduleOwner
}) {
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch })
  const type = PAY_COMPANY_TYPES.find(t => t.value === draft.payType) ?? PAY_COMPANY_TYPES[0]
  const profile = useProfile()
  // Lo de choferes (% del viaje y ruta) solo a choferes, o si la compañía ya lo
  // usaba al abrirla (así no desaparece al apagarlo). Mientras llega el perfil
  // se ofrece todo, como antes.
  const [opened] = useState(draft)
  const driving = !profile || offersDrivingTools(profile.workType)
  const payTypes = PAY_COMPANY_TYPES.filter(t => driving || t.value !== 'fare_share' || opened.payType === 'fare_share')
  // El total del día se anota entero: sin cronómetro, ruta ni parking por trabajo
  const dayTotal = draft.payType === 'daily_total'
  const showTrip = !dayTotal && (driving || opened.trackTrip)
  const showTripMeter = driving || opened.tripMeter
  const showParking = !dayTotal && (driving || opened.parkingAllowance !== '')
  const parking = parkingOf(draft)
  const example = workProfileOf(profile?.workType)?.companyExample ?? 'Ej: Transportes López'

  return (
    <div className="space-y-5">
      <label className={labelClass}>
        Nombre
        <input
          type="text"
          value={draft.name}
          maxLength={60}
          onChange={e => set({ name: e.target.value })}
          placeholder={example}
          className={inputClass}
          style={{ fontSize: '16px' }}
          autoFocus={autoFocus}
        />
      </label>

      <div>
        <div className={labelClass}>Color</div>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {[PAY_ACCENT, ...COMPANY_COLORS.filter(c => c !== PAY_ACCENT)].map(color => (
            <button
              key={color}
              type="button"
              onClick={() => set({ color })}
              aria-label={`Color ${color}`}
              aria-pressed={draft.color === color}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-transform touch-manipulation ${draft.color === color ? 'scale-110 ring-2 ring-offset-2' : 'hover:scale-105'}`}
              style={{ backgroundColor: shownColor(color), ['--tw-ring-color' as string]: shownColor(color) }}
            >
              {draft.color === color && <Check className="h-4 w-4 text-white" />}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className={labelClass}>¿Cómo te paga?</div>
        <div className={`mt-1.5 grid gap-1.5 ${payTypes.length === 4 ? 'grid-cols-2' : 'grid-cols-3'}`} role="radiogroup" aria-label="Cómo te paga">
          {payTypes.map(option => {
            const active = draft.payType === option.value
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => set({ payType: option.value })}
                className={`flex flex-col items-center gap-1 rounded-xl border px-1.5 py-3 text-center text-[13px] font-semibold leading-tight transition-all touch-manipulation ${active ? 'border-transparent text-white shadow-sm' : 'border-ink/[0.16] text-ink hover:bg-ink/[0.04]'}`}
                style={active ? { backgroundColor: PAY_ACCENT } : undefined}
              >
                {TYPE_ICONS[option.value]}
                {option.label}
              </button>
            )
          })}
        </div>
        <p className="mt-1.5 text-[12px] text-ink-2">{type.help}</p>
      </div>

      {draft.payType === 'fare_share' && <FareSetup value={draft.fare} onChange={fare => set({ fare })} />}

      {hasRate(draft.payType) && (
        <label className={labelClass}>
          {draft.payType === 'per_day' ? 'Te paga por día' : 'Te paga por trabajo'}
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 mt-0.5 -translate-y-1/2 text-ink-3">$</span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              value={draft.rate}
              onChange={e => set({ rate: e.target.value })}
              placeholder="0.00"
              className={`${inputClass} pl-7 text-[20px] font-bold tabular-nums`}
              style={{ fontSize: '20px' }}
            />
          </div>
        </label>
      )}

      <div>
        <div className={labelClass}>¿Cuándo te paga?</div>
        <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-xl bg-ink/[0.06] p-1" role="radiogroup" aria-label="Cuándo te paga">
          {([[true, 'Después', 'por periodos'], [false, 'Al terminar', 'el mismo día']] as const).map(([later, label, sub]) => {
            const active = draft.paysLater === later
            return (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${label}: ${sub}`}
                onClick={() => set({ paysLater: later })}
                className={`rounded-lg py-2 text-center transition-all touch-manipulation ${active ? `bg-white shadow-sm ${later ? 'text-amber-700' : 'text-emerald-700'}` : 'text-ink-2'}`}
              >
                <span className="block text-[13px] font-semibold">{label}</span>
                <span className="block text-[11px] opacity-80">{sub}</span>
              </button>
            )
          })}
        </div>
        <p className="mt-1.5 text-[11px] text-ink-2">Cada trabajo queda por cobrar hasta que anotes su pago con la foto del reporte.</p>
      </div>

      {draft.paysLater && (
        <div className="animate-fade-in">
          <div className={labelClass}>¿Cada cuánto te paga?</div>
          <div className="mt-1.5">
            <PayScheduleField
              value={draft.schedule}
              onChange={schedule => set({ schedule })}
              owner={owner}
              today={getFloridaDateString()}
              allowNone
              inputClass={inputClass}
            />
          </div>
        </div>
      )}

      <div>
        <div className={labelClass}>Te paga con <span className="font-normal text-ink-3">(opcional)</span></div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {PAYMENT_METHODS.map(m => {
            const active = draft.paymentMethod === m.value
            return (
              <button
                key={m.value}
                type="button"
                onClick={() => set({ paymentMethod: active ? '' : m.value })}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation ${active ? 'bg-brand-gradient text-white' : 'bg-ink/[0.06] text-ink hover:bg-ink/[0.12]'}`}
              >
                {METHOD_ICONS[m.value]}
                {m.label}
              </button>
            )
          })}
        </div>
      </div>

      {!dayTotal && (
      <button
        type="button"
        role="switch"
        aria-checked={draft.timerEnabled}
        onClick={() => set({ timerEnabled: !draft.timerEnabled })}
        className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors touch-manipulation ${draft.timerEnabled ? 'border-brand bg-ink/[0.02]' : 'border-ink/[0.16]'}`}
      >
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
          <Timer className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-ink">Usar cronómetro</span>
          <span className="block text-[12px] text-ink-2">
            {draft.timerEnabled ? 'Inicias y terminas cada trabajo con el cronómetro' : 'Sin cronómetro: anotas cada trabajo con su hora y su pago'}
          </span>
        </span>
        <span className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors ${draft.timerEnabled ? 'bg-brand' : 'bg-ink/[0.2]'}`}>
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${draft.timerEnabled ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
        </span>
      </button>
      )}

      {showTrip && (
        <button
          type="button"
          role="switch"
          aria-checked={draft.trackTrip}
          onClick={() => set({ trackTrip: !draft.trackTrip })}
          className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors touch-manipulation ${draft.trackTrip ? 'border-brand bg-ink/[0.02]' : 'border-ink/[0.16]'}`}
        >
          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
            <Route className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-ink">Ruta del viaje</span>
            <span className="block text-[12px] text-ink-2">Recogida y destino (A → B), millas, tiempo y captura del GPS en cada trabajo</span>
          </span>
          <span className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors ${draft.trackTrip ? 'bg-brand' : 'bg-ink/[0.2]'}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${draft.trackTrip ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
          </span>
        </button>
      )}

      {/* Trip del tablero por jornada: solo si el chofer paga su gasolina con esta compañía */}
      {showTripMeter && (
        <button
          type="button"
          role="switch"
          aria-checked={draft.tripMeter}
          onClick={() => set({ tripMeter: !draft.tripMeter })}
          className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors touch-manipulation ${draft.tripMeter ? 'border-brand bg-ink/[0.02]' : 'border-ink/[0.16]'}`}
        >
          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
            <Gauge className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-ink">Registrar Trip del día</span>
            <span className="block text-[12px] text-ink-2">Si tú pagas la gasolina: al ponerte on duty y off duty te pide el Trip del tablero</span>
          </span>
          <span className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors ${draft.tripMeter ? 'bg-brand' : 'bg-ink/[0.2]'}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${draft.tripMeter ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
          </span>
        </button>
      )}

      {/* Parking fijo: la compañía paga siempre lo mismo y la diferencia sale en el Resumen */}
      {showParking && (
        <div className={`rounded-xl border px-3 py-2.5 transition-colors ${parking ? 'border-brand bg-ink/[0.02]' : 'border-ink/[0.16]'}`}>
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
              <SquareParking className="h-4 w-4" />
            </span>
            <label htmlFor="parking-allowance" className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold text-ink">Parking fijo por trabajo</span>
              <span className="block text-[12px] text-ink-2">Opcional: si te paga siempre lo mismo de parking</span>
            </label>
            <div className="relative w-24 flex-shrink-0">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3">$</span>
              <input
                id="parking-allowance"
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                max="1000"
                value={draft.parkingAllowance}
                onChange={e => set({ parkingAllowance: e.target.value })}
                placeholder="—"
                className="w-full rounded-lg border border-ink/[0.16] bg-white py-2 pl-6 pr-2 text-right font-bold tabular-nums text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none"
                style={{ fontSize: '16px' }}
              />
            </div>
          </div>
          {parking !== null && (
            <p className={`mt-2 text-[12px] ${Number.isNaN(parking) ? 'text-[#dc2626]' : 'text-ink-2'}`}>
              {Number.isNaN(parking)
                ? 'Escribe un monto entre $0.01 y $1,000, o déjalo vacío.'
                : <ParkingHelp amount={parking} fareShare={draft.payType === 'fare_share'} />}
            </p>
          )}
        </div>
      )}

      <Preview draft={draft} />
    </div>
  )
}

/** Para la API. La frecuencia solo va si cambió respecto a `saved` (así no se agregan versiones de más) */
function bodyOf(draft: Draft, saved: ScheduleDraft) {
  return {
    paySchedule: !draft.paysLater || sameScheduleDraft(draft.schedule, saved) ? undefined : scheduleBody(draft.schedule),
    name: draft.name,
    color: draft.color,
    payType: draft.payType,
    rate: hasRate(draft.payType) ? rateOf(draft) : null,
    paysLater: draft.paysLater,
    paymentMethod: draft.paymentMethod || null,
    // El total del día se anota entero: sin ruta, parking ni cronómetro por trabajo
    trackTrip: draft.payType === 'daily_total' ? false : draft.trackTrip,
    tripMeter: draft.tripMeter,
    parkingAllowance: draft.payType === 'daily_total' ? null : parkingOf(draft),
    timerEnabled: draft.payType === 'daily_total' ? false : draft.timerEnabled,
    ...(draft.payType === 'fare_share' ? { fare: draft.fare } : {}),
  }
}

/** Por qué no se puede guardar como está; null = se puede */
function blockedReason(draft: Draft): string | null {
  if (!draft.name.trim()) return 'Escribe el nombre de la compañía'
  if (draft.payType !== 'daily_total' && Number.isNaN(parkingOf(draft))) return 'Revisa el parking fijo'
  if (draft.payType === 'fare_share') return fareSettingsValid(draft.fare) ? null : 'Revisa los % del viaje'
  return !hasRate(draft.payType) || rateOf(draft) > 0 ? null : 'Escribe cuánto te paga'
}

function canSave(draft: Draft): boolean {
  return blockedReason(draft) === null
}

type CompanyBody = ReturnType<typeof bodyOf>

const COMPANY_CHANGE_FIELDS: readonly ChangeField<CompanyBody>[] = [
  ['name', 'nombre'],
  ['color', 'color'],
  ['payType', 'cómo te paga'],
  ['rate', 'pago'],
  ['fare', '% del viaje'],
  ['paysLater', 'cuándo te paga'],
  ['paySchedule', 'cada cuánto te paga'],
  ['paymentMethod', 'método de pago'],
  ['timerEnabled', 'cronómetro'],
  ['trackTrip', 'ruta del viaje'],
  ['tripMeter', 'Trip del día'],
  ['parkingAllowance', 'parking fijo'],
]

/** Lo que se manda al salir de editar una compañía */
interface CompanyPatch {
  readonly id: string
  readonly body: CompanyBody & { readonly applyFrom?: string }
}

/** La hoja guarda al salir; el formulario de editar solo cuenta cómo está */
interface CompanyAutoSave {
  readonly exitRef: RefObject<ExitState<CompanyPatch> | null>
  readonly saving: boolean
  readonly problem: string | null
  readonly onDiscard: () => void
  readonly onKeepEditing: () => void
}

function patchCompany(patch: CompanyPatch, keepalive = false) {
  return fetch(`/api/payment/companies/${patch.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch.body),
    keepalive,
  })
}

function ErrorBox({ text }: { readonly text: string }) {
  return <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626] animate-fade-in">{text}</div>
}

// ── Nueva ─────────────────────────────────────────────────────────────────────

function CreateCompany({ onCreated }: { readonly onCreated: (company: PayCompany) => void }) {
  const [initial] = useState(() => draftOf())
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    setBusy(true)
    setError(null)
    const result = await sendJson('/api/payment/companies', 'POST', bodyOf(draft, initial.schedule))
    setBusy(false)
    if (!result.ok) setError(result.error ?? 'No se pudo crear')
    else onCreated(result.data as PayCompany)
  }

  return (
    <form className="space-y-5" onSubmit={e => { e.preventDefault(); if (canSave(draft) && !busy) save() }}>
      <CompanyFields draft={draft} onChange={setDraft} autoFocus owner={NEW_OWNER} />
      {error && <ErrorBox text={error} />}
      <button
        type="submit"
        disabled={!canSave(draft) || busy}
        className="flex w-full items-center justify-center gap-2 rounded-xl py-3 text-[15px] font-semibold text-white disabled:opacity-50 touch-manipulation active:scale-[0.99]"
        style={{ backgroundColor: PAY_ACCENT }}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
        {busy ? 'Creando…' : 'Crear compañía'}
      </button>
    </form>
  )
}

// ── Editar ────────────────────────────────────────────────────────────────────

function EditCompany({ company, autoSave, onChanged, onGone }: {
  readonly company: PayCompany
  /** Sin botón Guardar: lo cambiado se guarda al salir (volver o cerrar) */
  readonly autoSave: CompanyAutoSave
  readonly onChanged: (message: string) => void
  readonly onGone: () => void
}) {
  const today = getFloridaDateString()
  const [draft, setDraft] = useState(() => draftOf(company))
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Cambió lo que paga por día: también se pueden actualizar días ya anotados
  const [applyPast, setApplyPast] = useState(false)
  const [applyFrom, setApplyFrom] = useState(() => getPayPeriod(today, 1).start)

  const rateChanged = draft.payType === 'per_day' && company.payType === 'per_day' && rateOf(draft) > 0 && rateOf(draft) !== company.rate
  const saved = draftOf(company)
  const currentPeriod = scheduledPeriod(company.paySchedules, today)
  const body = bodyOf(draft, saved.schedule)
  const changes = changedParts(bodyOf(saved, saved.schedule), body, COMPANY_CHANGE_FIELDS)
  const blocked = blockedReason(draft)
  usePublishExit(autoSave.exitRef, {
    changes,
    blocked,
    draft: { id: company.id, body: { ...body, applyFrom: rateChanged && applyPast ? applyFrom : undefined } },
  })

  const toggleArchived = async () => {
    setBusy('archive')
    setError(null)
    const result = await sendJson(`/api/payment/companies/${company.id}`, 'PATCH', { archived: !company.archived })
    setBusy(null)
    if (!result.ok) setError(result.error ?? 'No se pudo guardar')
    else onChanged(company.archived ? `${company.name} volvió a la lista` : `${company.name} archivada`)
  }

  return (
    <div className="space-y-6">
      {/* Cómo va con esta compañía */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-ink/[0.04] px-3 py-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">Registros</div>
          <div className="mt-0.5 text-[17px] font-bold tabular-nums text-ink">{company.jobCount}</div>
        </div>
        <div className={`rounded-xl px-3 py-2.5 ${company.pending > 0 ? 'bg-amber-50' : 'bg-emerald-50'}`}>
          <div className={`text-[10px] font-semibold uppercase tracking-wide ${company.pending > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>Te debe</div>
          <div className={`mt-0.5 text-[17px] font-bold tabular-nums ${company.pending > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
            {company.pending > 0 ? formatCurrency(company.pending) : 'Nada'}
          </div>
        </div>
      </div>
      {currentPeriod && company.paysLater && (
        <p className="-mt-4 flex items-start gap-1.5 text-[12px] text-ink-2">
          <CalendarDays className="mt-px h-3.5 w-3.5 flex-shrink-0" />
          <span>
            Periodo actual {formatRange(currentPeriod.start, currentPeriod.end)}
            {company.upcoming > 0 && <> · <b className="font-semibold text-ink">{formatCurrency(company.upcoming)}</b> por cobrar al cerrar</>}
          </span>
        </p>
      )}

      <form className="space-y-4" onSubmit={e => e.preventDefault()}>
        <CompanyFields draft={draft} onChange={setDraft} autoFocus={false} owner={company} />

        {rateChanged && company.jobCount > 0 && (
          <div className="space-y-2 rounded-xl border border-ink/[0.16] p-3 animate-fade-in">
            <label className="flex items-start gap-2.5 text-[13px] text-ink touch-manipulation">
              <input type="checkbox" checked={applyPast} onChange={e => setApplyPast(e.target.checked)} className="mt-0.5 h-4 w-4" style={{ accentColor: PAY_ACCENT }} />
              <span>
                <span className="font-semibold">Actualizar también días ya anotados</span>
                <span className="block text-[12px] text-ink-2">Si no, los días anteriores conservan {company.rate ? shortMoney(company.rate) : 'su pago'} y el nuevo monto aplica desde hoy.</span>
              </span>
            </label>
            {applyPast && (
              <label className="block pl-6 text-[11px] text-ink-2">
                Desde
                <input type="date" value={applyFrom} max={today} onChange={e => setApplyFrom(e.target.value || today)} className={inputClass} style={{ fontSize: '16px' }} />
              </label>
            )}
          </div>
        )}

        {error && <ErrorBox text={error} />}
      </form>

      <section className="space-y-2 border-t border-ink/[0.09] pt-4">
        <button
          type="button"
          onClick={toggleArchived}
          disabled={busy !== null}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-ink/[0.16] py-2.5 text-[14px] font-semibold text-ink hover:bg-ink/[0.04] disabled:opacity-50 touch-manipulation"
        >
          {company.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
          {company.archived ? 'Volver a mostrarla' : 'Archivar (ocultarla sin perder su historial)'}
        </button>
        {confirmDelete ? (
          // Dice qué se va con ella (sus trabajos, pagos y trabajos por correo) antes de borrarla
          <DeleteCompanyPanel
            company={company}
            offerArchive={false}
            onBusy={value => setBusy(value ? 'delete' : null)}
            onDeleted={message => {
              onChanged(message)
              onGone()
            }}
            onArchived={message => onChanged(message)}
            onCancel={() => setConfirmDelete(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            disabled={busy !== null}
            className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[14px] font-semibold text-[#dc2626] hover:bg-[#fef2f2] disabled:opacity-50 touch-manipulation"
          >
            <Trash2 className="h-4 w-4" /> Borrar compañía
          </button>
        )}
      </section>

      {/* Pegada abajo: qué se guarda al salir, o por qué no se guardó */}
      <div className="sticky bottom-0 -mx-5 -mb-5 border-t border-ink/[0.09] bg-white px-5 pb-4 pt-2">
        <AutoSaveBar
          changes={changes}
          saving={autoSave.saving}
          blocked={blocked}
          problem={autoSave.problem}
          onDiscard={autoSave.onDiscard}
          onKeepEditing={autoSave.onKeepEditing}
        />
      </div>
    </div>
  )
}

// ── Lista ─────────────────────────────────────────────────────────────────────

/** "paga cada quincena", "paga después" o "paga al terminar" */
function paysWhen(company: PayCompany): string {
  if (!company.paysLater) return 'paga al terminar'
  const frequency = frequencyAt(company.paySchedules, getFloridaDateString())
  return frequency ? `paga cada ${periodWords(frequency).noun}` : 'paga después'
}

function CompanyRow({ company, onOpen }: { readonly company: PayCompany; readonly onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className={`flex w-full items-center gap-3 px-3 py-3 text-left transition-colors hover:bg-ink/[0.03] touch-manipulation ${company.archived ? 'opacity-60' : ''}`}>
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-[14px] font-bold text-white" style={{ backgroundColor: company.color }}>
        {company.name.trim().charAt(0).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-semibold text-ink">
          {company.name}
          {company.archived && <span className="ml-1.5 text-[11px] font-normal text-ink-2">(archivada)</span>}
        </div>
        <div className="truncate text-[12px] text-ink-2">
          {describePay(company)} · {paysWhen(company)}
        </div>
      </div>
      {company.pending > 0 && (
        <span className="flex-shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800">
          Te debe {formatCurrency(company.pending)}
        </span>
      )}
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" />
    </button>
  )
}

export function PayCompanyManager({ companies, startCreating = false, editId, onClose, onChanged }: PayCompanyManagerProps) {
  const [view, setView] = useState<View>(() => {
    if (editId && companies.some(c => c.id === editId)) return { mode: 'edit', id: editId }
    return { mode: startCreating || companies.length === 0 ? 'create' : 'list' }
  })

  const editing = view.mode === 'edit' ? companies.find(c => c.id === view.id) : undefined

  // Editar una compañía no tiene botón Guardar: al volver o cerrar se guarda lo cambiado
  const editExit = useSaveOnExit<CompanyPatch, string>({
    save: async (patch, parts) => {
      let json: { success?: boolean; error?: string; data?: { updatedDays?: number } }
      try {
        json = await (await patchCompany(patch)).json()
      } catch {
        throw new Error('Error de conexión. Intenta de nuevo.')
      }
      if (!json.success) throw new Error(json.error || 'No se pudo guardar')
      const updatedDays = json.data?.updatedDays ?? 0
      const message = savedMessage(parts)
      return updatedDays > 0 ? `${message} · ${countLabel(updatedDays, true)} actualizados` : message
    },
    onHide: patch => { patchCompany(patch, true).catch(() => { /* al volver se guarda al salir */ }) },
  })
  // Lo que pidió salir (volver a la lista o cerrar), para "Salir sin guardar"
  const pendingRef = useRef<(() => void) | null>(null)
  const leaveEdit = (next: () => void) => {
    if (view.mode !== 'edit') { next(); return }
    pendingRef.current = next
    void editExit.leave(message => {
      if (message) onChanged(message)
      next()
    })
  }
  const discardEdit = () => editExit.discard(() => pendingRef.current?.())
  const backToList = () => leaveEdit(() => setView({ mode: 'list' }))
  // Se abrió desde la lista: la X vuelve a la lista (no cierra todo)
  const [fromList, setFromList] = useState(false)
  const dismiss = () => (view.mode === 'edit' && fromList ? backToList() : leaveEdit(onClose))

  // Escape cierra la hoja (guardando lo editado)
  const dismissRef = useRef(dismiss)
  useEffect(() => { dismissRef.current = dismiss })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dismissRef.current() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  let title = 'Compañías'
  let subtitle = 'Quién te paga y cuánto'
  if (view.mode === 'create') {
    title = 'Nueva compañía'
    subtitle = 'Quién te paga y cómo'
  } else if (editing) {
    title = editing.name
    subtitle = describePay(editing)
  }
  const canGoBack = view.mode !== 'list' && companies.length > 0

  return createPortal(
    <dialog open aria-label={title} className="fixed inset-0 z-[9999] m-0 flex h-full max-h-none w-full max-w-none items-end justify-center border-0 bg-transparent p-0 sm:items-center">
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-black/50 animate-fade-in-backdrop" onClick={dismiss} />
      <div className="relative flex max-h-[94dvh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl animate-slide-up-modal sm:max-h-[90dvh] sm:rounded-2xl">
        <div className="flex justify-center pt-2 sm:hidden"><span className="h-1 w-10 rounded-full bg-ink/[0.2]" /></div>
        <div className="flex items-start gap-2 border-b border-ink/[0.09] px-5 pb-3 pt-3 sm:pt-5">
          {canGoBack && (
            <button type="button" onClick={backToList} disabled={editExit.saving} aria-label="Volver" className="-ml-2 rounded-lg p-1.5 text-ink-2 hover:bg-ink/[0.08]">
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[17px] font-bold text-ink">{title}</h2>
            <p className="truncate text-[12px] text-ink-2">{subtitle}</p>
          </div>
          <button type="button" onClick={dismiss} disabled={editExit.saving} aria-label="Cerrar" className="rounded-xl bg-ink/[0.06] p-2 text-ink-2 hover:bg-ink/[0.12]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-5 pb-safe">
          {view.mode === 'list' && (
            <div className="space-y-3">
              <p className="text-[13px] text-ink-2">
                Guarda las compañías que te pagan. Al elegir una, el pago se anota solo (por día o por trabajo) y en Cobros ves cuánto te debe cada una.
              </p>
              <div className="divide-y divide-ink/[0.09] overflow-hidden rounded-xl border border-ink/[0.09]">
                {companies.map(company => (
                  <CompanyRow key={company.id} company={company} onOpen={() => { setFromList(true); setView({ mode: 'edit', id: company.id }) }} />
                ))}
              </div>
              <button
                type="button"
                onClick={() => setView({ mode: 'create' })}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed py-3 text-[14px] font-semibold hover:bg-brand/[0.05] touch-manipulation"
                style={{ borderColor: PAY_ACCENT, color: PAY_ACCENT }}
              >
                <Plus className="h-4 w-4" /> Nueva compañía
              </button>
            </div>
          )}
          {view.mode === 'create' && (
            <>
              {companies.length === 0 && (
                <div className="mb-5 flex items-start gap-3 rounded-xl bg-brand/[0.07] px-3 py-3 text-[12px] leading-relaxed text-ink">
                  <Building2 className="mt-0.5 h-4 w-4 flex-shrink-0" style={{ color: PAY_ACCENT }} />
                  <span>¿Una empresa te paga un monto fijo por día o por trabajo? Guárdala y la app anota el pago sola, te dice cuánto te sale por hora y cuánto te debe.</span>
                </div>
              )}
              <CreateCompany
                onCreated={company => {
                  onChanged(`${company.name} agregada`, company)
                  onClose()
                }}
              />
            </>
          )}
          {view.mode === 'edit' && editing && (
            <EditCompany
              key={editing.id}
              company={editing}
              autoSave={{
                exitRef: editExit.exitRef,
                saving: editExit.saving,
                problem: editExit.problem,
                onDiscard: discardEdit,
                onKeepEditing: editExit.dismiss,
              }}
              onChanged={message => onChanged(message)}
              onGone={() => { editExit.discard(() => setView({ mode: 'list' })) }}
            />
          )}
        </div>
      </div>
    </dialog>,
    document.body
  )
}
