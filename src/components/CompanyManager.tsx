'use client'

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { X, Plus, ChevronRight, ArrowLeft, Archive, ArchiveRestore, Trash2, Check, Coffee, Timer } from 'lucide-react'
import {
  BREAK_AFTER_OPTIONS, BREAK_MINUTE_OPTIONS, COMPANY_COLORS, DAY_NAMES, FIRST_RULE_DATE, PAY_TYPES,
  breakRuleOf, describeBreak, describeRule, ruleFor, scheduleShortLabel, weekShortLabel,
  type Company, type PayRule, type PayType,
} from '@/lib/companies'
import { vehicleKind, type VehicleGratuity, type VehicleRate } from '@/lib/pay-guide'
import { HOURLY_VEHICLES, vehicleLabel } from '@/lib/payment-jobs'
import { payPeriodOf, periodWords, type ScheduleOwner } from '@/lib/pay-schedule'
import { PayScheduleField, sameScheduleDraft, scheduleBody, scheduleDraftOf, type ScheduleDraft } from './PayScheduleField'
import { getFloridaDateString } from '@/lib/utils'
import { formatKeyLong } from '@/lib/report-format'
import { refreshCompanies } from '@/hooks/useCompanies'
import { useProfile } from '@/hooks/useProfile'
import { offersDrivingTools, workProfileOf } from '@/lib/work-profiles'
import { AutoSaveBar } from './ui/AutoSaveBar'
import { notify } from './ui/SaveNotice'
import { usePublishExit, useSaveOnExit } from '@/hooks/useSaveOnExit'
import { changedParts, savedMessage, type ChangeField, type ExitState } from '@/lib/auto-save'
import { onShownColor, shownColor } from '@/lib/display'

interface CompanyManagerProps {
  readonly companies: Company[]
  readonly onClose: () => void
  /** Se llama después de crear o modificar una compañía */
  readonly onChanged: () => void
  /** Abre directamente el formulario de nueva compañía */
  readonly startCreating?: boolean
  /** Abre directamente la configuración de esta compañía */
  readonly editId?: string
}

type View = { mode: 'list' } | { mode: 'create' } | { mode: 'edit'; id: string }

const inputClass = 'mt-0.5 w-full px-3 py-2 text-[14px] border border-ink/[0.16] rounded-lg bg-white text-ink focus:outline-none focus:border-brand'
const sectionTitle = 'text-[11px] font-semibold uppercase tracking-wide text-ink-2'

async function sendJson(url: string, method: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = await res.json()
    return data.success ? null : data.error || 'No se pudo guardar'
  } catch {
    return 'Error de conexión'
  }
}

// ── Esquema de pago (tipo, tarifa y overtime) ─────────────────────────────────

interface RuleDraft {
  payType: PayType
  hourlyRate: string
  overtimeAfterHours: string
  overtimeMultiplier: string
  /** Propina que paga la compañía con cada vehículo, como se escribe */
  gratuities: Record<string, string>
  /** La hora con cada vehículo, como se escribe (vacío: la tarifa general) */
  vehicleRates: Record<string, string>
  /** Horas que garantiza en cada trabajo; vacío: paga solo lo trabajado */
  minHours: string
}

/** Las propinas escritas, para guardarlas (sin monto: no paga una fija con ese vehículo) */
function gratuityList(gratuities: RuleDraft['gratuities']): VehicleGratuity[] {
  return Object.entries(gratuities)
    .map(([vehicle, value]) => ({ vehicle, amount: Number.parseFloat(value.replace(',', '.')) }))
    .filter(({ amount }) => Number.isFinite(amount) && amount > 0)
    .sort((a, b) => a.vehicle.localeCompare(b.vehicle))
}

/** Las horas por vehículo escritas, para guardarlas (sin monto: la tarifa general) */
function vehicleRateList(rates: RuleDraft['vehicleRates']): VehicleRate[] {
  return Object.entries(rates)
    .map(([vehicle, value]) => ({ vehicle, rate: Number.parseFloat(value.replace(',', '.')) }))
    .filter(({ rate }) => Number.isFinite(rate) && rate > 0)
    .sort((a, b) => a.vehicle.localeCompare(b.vehicle))
}

const ruleBody = (rule: RuleDraft) => ({ ...rule, gratuities: gratuityList(rule.gratuities), vehicleRates: vehicleRateList(rule.vehicleRates) })

function draftFromRule(rule?: PayRule): RuleDraft {
  return {
    payType: rule?.payType ?? 'hourly',
    hourlyRate: rule ? String(rule.hourlyRate) : '',
    overtimeAfterHours: rule?.overtimeAfterHours == null ? '' : String(rule.overtimeAfterHours),
    overtimeMultiplier: rule?.overtimeMultiplier == null ? '1.5' : String(rule.overtimeMultiplier),
    gratuities: Object.fromEntries((rule?.gratuities ?? []).map(({ vehicle, amount }) => [vehicleKind(vehicle) ?? vehicle, String(amount)])),
    vehicleRates: Object.fromEntries((rule?.vehicleRates ?? []).map(({ vehicle, rate }) => [vehicleKind(vehicle) ?? vehicle, String(rate)])),
    minHours: rule?.minHours == null ? '' : String(rule.minHours),
  }
}

/** La propina fija que paga la compañía en cada trabajo, según el vehículo */
function GratuityFields({ values, onChange }: { readonly values: RuleDraft['gratuities']; readonly onChange: (values: RuleDraft['gratuities']) => void }) {
  // Los de la lista y cualquier otro que ya tenga una propina guardada
  const vehicles = [...HOURLY_VEHICLES, ...Object.keys(values).filter(key => !HOURLY_VEHICLES.some(v => v.value === key)).map(key => ({ value: key, label: vehicleLabel(key) ?? key }))]
  return (
    <div className="rounded-lg border border-ink/[0.16] p-3">
      <div className="text-[13px] font-semibold text-ink">Propina que paga en cada trabajo</div>
      <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">Se suma sola según el vehículo. Vacío: no paga una fija. El driving time se suma cuando la nota del trabajo dice las horas, al precio de la hora.</p>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {vehicles.map(vehicle => (
          <label key={vehicle.value} className="block min-w-0 text-[11px] text-ink-2">
            <span className="block truncate">{vehicle.label} ($)</span>
            <input type="number" inputMode="decimal" step="0.01" min="0" placeholder="—" value={values[vehicle.value] ?? ''} onChange={e => onChange({ ...values, [vehicle.value]: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
          </label>
        ))}
      </div>
    </div>
  )
}

/** La hora según el vehículo del trabajo: la que no se escribe es la tarifa general */
function VehicleRateFields({ values, general, onChange }: { readonly values: RuleDraft['vehicleRates']; readonly general: string; readonly onChange: (values: RuleDraft['vehicleRates']) => void }) {
  // Los de la lista y cualquier otro que ya tenga una hora guardada
  const vehicles = [...HOURLY_VEHICLES, ...Object.keys(values).filter(key => !HOURLY_VEHICLES.some(v => v.value === key)).map(key => ({ value: key, label: vehicleLabel(key) ?? key }))]
  const generalRate = Number.parseFloat(general)
  const hasGeneral = Number.isFinite(generalRate) && generalRate > 0
  return (
    <div className="rounded-lg border border-ink/[0.16] p-3">
      <div className="text-[13px] font-semibold text-ink">Tarifa por hora según el vehículo ($/hora)</div>
      <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">Cada trabajo se paga con la hora del vehículo que elijas. Vacío: {hasGeneral ? `$${general}` : 'la tarifa de arriba'} la hora.</p>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {vehicles.map(vehicle => (
          <label key={vehicle.value} className="block min-w-0 text-[11px] text-ink-2">
            <span className="block truncate">{vehicle.label}</span>
            <input type="number" inputMode="decimal" step="0.01" min="0" placeholder={hasGeneral ? general : '—'} value={values[vehicle.value] ?? ''} onChange={e => onChange({ ...values, [vehicle.value]: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
          </label>
        ))}
      </div>
    </div>
  )
}

/** Las horas que la compañía paga aunque el trabajo dure menos */
function MinHoursField({ value, rate, onChange }: { readonly value: string; readonly rate: string; readonly onChange: (value: string) => void }) {
  const hours = Number.parseFloat(value)
  const pay = hours * Number.parseFloat(rate)
  return (
    <div className="rounded-lg border border-ink/[0.16] p-3">
      <label className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-[13px] font-semibold text-ink">Horas garantizadas por trabajo</span>
        <input type="number" inputMode="decimal" step="0.5" min="0" max="24" placeholder="—" value={value} onChange={e => onChange(e.target.value)} className={`${inputClass} !mt-0 !w-20 flex-shrink-0 text-right`} style={{ fontSize: '16px' }} />
      </label>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
        {pay > 0 ? `Si un trabajo dura menos de ${hours} horas, cobras igual $${pay.toFixed(2)}. Lo que falte se suma solo.` : 'Lo mínimo que te pagan aunque el trabajo dure menos. Vacío: te pagan solo lo trabajado.'}
      </p>
    </div>
  )
}

function RuleFields({ draft, onChange, vehicleRates, gratuities, minHours }: {
  readonly draft: RuleDraft
  readonly onChange: (draft: RuleDraft) => void
  /** Registra el vehículo: se puede acordar una hora por vehículo */
  readonly vehicleRates: boolean
  /** Registra el vehículo y paga con desglose: se puede acordar una propina por vehículo */
  readonly gratuities: boolean
  /** Paga con desglose: se pueden acordar horas garantizadas */
  readonly minHours: boolean
}) {
  const set = (patch: Partial<RuleDraft>) => onChange({ ...draft, ...patch })
  const hasOvertime = draft.payType !== 'hourly'
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        {PAY_TYPES.map(option => (
          <button
            key={option.value}
            type="button"
            onClick={() => set({
              payType: option.value,
              // Valores habituales al elegir overtime: 40 h/semana u 8 h/día
              overtimeAfterHours: option.value === 'hourly' ? draft.overtimeAfterHours
                : draft.overtimeAfterHours || (option.value === 'daily_overtime' ? '8' : '40'),
            })}
            className={`w-full text-left rounded-lg border px-3 py-2 transition-colors touch-manipulation ${draft.payType === option.value ? 'border-brand bg-ink/[0.04]' : 'border-ink/[0.16] hover:bg-ink/[0.03]'}`}
          >
            <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
              <span className={`h-3.5 w-3.5 rounded-full border-2 ${draft.payType === option.value ? 'border-brand bg-brand' : 'border-ink-4'}`} />
              {option.label}
            </div>
            <div className="pl-[22px] text-[12px] text-ink-2">{option.help}</div>
          </button>
        ))}
      </div>
      <div className={`grid gap-2 ${hasOvertime ? 'grid-cols-3' : 'grid-cols-1'}`}>
        <label className="block text-[11px] text-ink-2">
          Tarifa ($/hora)
          <input type="number" inputMode="decimal" step="0.01" min="0" value={draft.hourlyRate} onChange={e => set({ hourlyRate: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
        </label>
        {hasOvertime && (
          <>
            <label className="block text-[11px] text-ink-2">
              Overtime después de (h/{draft.payType === 'daily_overtime' ? 'día' : 'semana'})
              <input type="number" inputMode="decimal" step="0.5" min="0" value={draft.overtimeAfterHours} onChange={e => set({ overtimeAfterHours: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
            </label>
            <label className="block text-[11px] text-ink-2">
              Multiplicador
              <input type="number" inputMode="decimal" step="0.25" min="1" value={draft.overtimeMultiplier} onChange={e => set({ overtimeMultiplier: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} />
            </label>
          </>
        )}
      </div>
      {vehicleRates && <VehicleRateFields values={draft.vehicleRates} general={draft.hourlyRate} onChange={values => set({ vehicleRates: values })} />}
      {minHours && <MinHoursField value={draft.minHours} rate={draft.hourlyRate} onChange={value => set({ minHours: value })} />}
      {gratuities && <GratuityFields values={draft.gratuities} onChange={values => set({ gratuities: values })} />}
    </div>
  )
}

// ── Datos de la compañía ──────────────────────────────────────────────────────

interface DetailsDraft {
  name: string
  color: string
  weekStartsOn: number
  trackJobNumber: boolean
  trackVehicle: boolean
  trackServiceType: boolean
  trackCompanyPaid: boolean
  trackTrip: boolean
  trackPayDetail: boolean
  /** Cronómetro para iniciar y terminar cada turno (apagado: horas a mano) */
  timerEnabled: boolean
  /** Correos del reporte semanal, separados por coma */
  reportEmails: string
  autoSendReport: boolean
  /** Break sin pago en minutos (0 = no se descuenta) */
  breakMinutes: number
  breakAfterHours: number
  /** Frecuencia de pago y primer día del periodo */
  schedule: ScheduleDraft
}

/** `driving`: solo se ofrece a choferes (o si la compañía ya lo registra) */
const TRACK_OPTIONS: { key: keyof Pick<DetailsDraft, 'trackJobNumber' | 'trackVehicle' | 'trackServiceType' | 'trackCompanyPaid' | 'trackPayDetail' | 'trackTrip'>; label: string; driving?: boolean }[] = [
  { key: 'trackJobNumber', label: 'Número de trabajo' },
  { key: 'trackVehicle', label: 'Vehículo', driving: true },
  { key: 'trackServiceType', label: 'Tipo de servicio (Hourly / P2P)', driving: true },
  { key: 'trackCompanyPaid', label: 'Lo que pagó la empresa (para comparar)' },
  { key: 'trackPayDetail', label: 'Driving time y propina que paga la empresa (desglose como el de su reporte)', driving: true },
  { key: 'trackTrip', label: 'Ruta del viaje (A → B, millas, tiempo y captura del GPS)', driving: true },
]

/** Compañía nueva: semanal, de lunes a domingo, sin versiones */
const NEW_OWNER = { paySchedules: [], weekStartsOn: 1 }

function draftFromCompany(company: Company | undefined, today: string): DetailsDraft {
  return {
    schedule: scheduleDraftOf(company ?? NEW_OWNER, today),
    name: company?.name ?? '',
    color: company?.color ?? COMPANY_COLORS[1],
    weekStartsOn: company?.weekStartsOn ?? 1,
    trackJobNumber: company?.trackJobNumber ?? false,
    trackVehicle: company?.trackVehicle ?? false,
    trackServiceType: company?.trackServiceType ?? false,
    trackCompanyPaid: company?.trackCompanyPaid ?? false,
    trackTrip: company?.trackTrip ?? false,
    trackPayDetail: company?.trackPayDetail ?? false,
    timerEnabled: company?.timerEnabled ?? true,
    reportEmails: company?.reportEmails.join(', ') ?? '',
    autoSendReport: company?.autoSendReport ?? false,
    breakMinutes: company?.breakMinutes ?? 0,
    breakAfterHours: company?.breakAfterHours ?? 6,
  }
}

/** Datos para la API: la frecuencia solo va si cambió (así no se agregan versiones de más) */
function detailsBody(draft: DetailsDraft, saved: ScheduleDraft) {
  const { schedule, ...fields } = draft
  return { ...fields, paySchedule: sameScheduleDraft(schedule, saved) ? undefined : scheduleBody(schedule) }
}

// ── Guardar al salir de editar ──────────────────────────────────────────────

type DetailsBody = ReturnType<typeof detailsBody>

const DETAILS_CHANGE_FIELDS: readonly ChangeField<DetailsBody>[] = [
  ['name', 'nombre'],
  ['color', 'color'],
  ['paySchedule', 'frecuencia de pago'],
  ['weekStartsOn', 'semana de trabajo'],
  ['timerEnabled', 'cronómetro'],
  [['trackJobNumber', 'trackVehicle', 'trackServiceType', 'trackCompanyPaid', 'trackPayDetail', 'trackTrip'], 'qué registras'],
  [['breakMinutes', 'breakAfterHours'], 'break'],
  ['reportEmails', 'correos del reporte'],
  ['autoSendReport', 'envío del reporte'],
]

/** El esquema para comparar: "30" y "30.00" son lo mismo; sin overtime no cuentan sus campos */
function ruleShape(rule: RuleDraft) {
  const num = (value: string) => {
    const n = Number.parseFloat(value)
    return Number.isFinite(n) ? n : null
  }
  const overtime = rule.payType !== 'hourly'
  return {
    payType: rule.payType,
    hourlyRate: num(rule.hourlyRate),
    overtimeAfterHours: overtime ? num(rule.overtimeAfterHours) : null,
    overtimeMultiplier: overtime ? num(rule.overtimeMultiplier) : null,
    vehicleRates: vehicleRateList(rule.vehicleRates),
    gratuities: gratuityList(rule.gratuities),
    minHours: num(rule.minHours) || null,
  }
}

/** "Mini Bus $35 · Motorcoach $50" */
function describeGratuities(gratuities: readonly VehicleGratuity[]): string {
  return gratuities.map(({ vehicle, amount }) => `${vehicleLabel(vehicle)} $${amount}`).join(' · ')
}

const RULE_CHANGE_FIELDS: readonly ChangeField<ReturnType<typeof ruleShape>>[] = [
  ['payType', 'esquema de pago'],
  ['hourlyRate', 'tarifa'],
  ['vehicleRates', 'tarifa por vehículo'],
  [['overtimeAfterHours', 'overtimeMultiplier'], 'overtime'],
  ['gratuities', 'propina por vehículo'],
  ['minHours', 'horas garantizadas'],
]

/** Lo que se manda al salir: los datos y/o una versión nueva de la tarifa */
interface CompanyPatch {
  readonly id: string
  readonly details: DetailsBody | null
  readonly rule: (ReturnType<typeof ruleBody> & { readonly effectiveFrom: string }) | null
}

interface CompanyAutoSave {
  readonly exitRef: RefObject<ExitState<CompanyPatch> | null>
  readonly saving: boolean
  readonly problem: string | null
  readonly onDiscard: () => void
  readonly onKeepEditing: () => void
}

const chipClass = (active: boolean) =>
  `rounded-full px-3 py-1.5 text-[13px] font-semibold transition-colors touch-manipulation ${active ? 'bg-brand-gradient text-white' : 'bg-ink/[0.06] text-ink hover:bg-ink/[0.12]'}`

/** Interruptor con ícono, título y una línea que explica el estado */
function SwitchRow({ icon, title, description, checked, onChange }: {
  readonly icon: ReactNode
  readonly title: string
  readonly description: string
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors touch-manipulation ${checked ? 'border-brand bg-ink/[0.02]' : 'border-ink/[0.16]'}`}
    >
      <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold text-ink">{title}</span>
        <span className="block text-[12px] text-ink-2">{description}</span>
      </span>
      <span className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors ${checked ? 'bg-brand' : 'bg-ink/[0.2]'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
      </span>
    </button>
  )
}

/** Break sin pago que la compañía descuenta de cada turno (opcional) */
function BreakFields({ draft, onChange }: { readonly draft: DetailsDraft; readonly onChange: (patch: Partial<DetailsDraft>) => void }) {
  const enabled = draft.breakMinutes > 0
  return (
    <div className={`rounded-lg border p-3 space-y-3 transition-colors ${enabled ? 'border-brand bg-ink/[0.02]' : 'border-ink/[0.16]'}`}>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        onClick={() => onChange({ breakMinutes: enabled ? 0 : 30 })}
        className="flex w-full items-center gap-3 text-left touch-manipulation"
      >
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
          <Coffee className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-ink">Te descuentan un break sin pago</span>
          <span className="block text-[12px] text-ink-2">
            {enabled ? describeBreak({ minutes: draft.breakMinutes, afterHours: draft.breakAfterHours }) : 'Ej: 30 min de almuerzo que no se paga'}
          </span>
        </span>
        <span className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors ${enabled ? 'bg-brand' : 'bg-ink/[0.2]'}`}>
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
        </span>
      </button>
      {enabled && (
        <div className="space-y-3 animate-fade-in">
          <div>
            <div className="mb-1.5 text-[11px] text-ink-2">¿Cuánto dura?</div>
            <div className="flex flex-wrap gap-1.5">
              {BREAK_MINUTE_OPTIONS.map(minutes => (
                <button key={minutes} type="button" onClick={() => onChange({ breakMinutes: minutes })} className={chipClass(draft.breakMinutes === minutes)}>
                  {minutes} min
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-[11px] text-ink-2">¿En qué turnos?</div>
            <div className="flex flex-wrap gap-1.5">
              {BREAK_AFTER_OPTIONS.map(option => (
                <button key={option.hours} type="button" onClick={() => onChange({ breakAfterHours: option.hours })} className={chipClass(draft.breakAfterHours === option.hours)}>
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-ink-2">
            Se descuenta al terminar cada turno. Si pausas el cronómetro durante el break, la pausa cuenta y no se descuenta dos veces. En un turno concreto lo puedes quitar.
          </p>
        </div>
      )}
    </div>
  )
}

function DetailsFields({ draft, onChange, owner }: {
  readonly draft: DetailsDraft
  readonly onChange: (draft: DetailsDraft) => void
  /** La compañía como está guardada (o una nueva) */
  readonly owner: ScheduleOwner
}) {
  const set = (patch: Partial<DetailsDraft>) => onChange({ ...draft, ...patch })
  const profile = useProfile()
  const today = getFloridaDateString()
  const words = periodWords(draft.schedule.frequency)
  // Lo de choferes solo a choferes, o si la compañía ya lo registraba al abrirla
  // (así no desaparece al apagarlo). Mientras llega el perfil se ofrece todo.
  const [opened] = useState(draft)
  const driving = !profile || offersDrivingTools(profile.workType)
  const trackOptions = TRACK_OPTIONS.filter(option => driving || !option.driving || opened[option.key])
  const example = workProfileOf(profile?.workType)?.companyExample ?? 'Ej: Transportes ABC'
  return (
    <div className="space-y-3">
      <label className="block text-[11px] text-ink-2">
        Nombre
        <input type="text" value={draft.name} maxLength={60} onChange={e => set({ name: e.target.value })} placeholder={example} className={inputClass} style={{ fontSize: '16px' }} />
      </label>
      <div>
        <div className="text-[11px] text-ink-2 mb-1">Color</div>
        <div className="flex gap-2 flex-wrap">
          {COMPANY_COLORS.map(color => (
            <button
              key={color}
              type="button"
              onClick={() => set({ color })}
              aria-label={`Color ${color}`}
              className="h-8 w-8 rounded-full flex items-center justify-center touch-manipulation ring-offset-2"
              style={{ backgroundColor: shownColor(color), boxShadow: draft.color === color ? `0 0 0 2px rgb(var(--bg-white)), 0 0 0 4px ${shownColor(color)}` : undefined }}
            >
              {draft.color === color && <Check className="h-4 w-4" style={{ color: onShownColor(color) }} />}
            </button>
          ))}
        </div>
      </div>
      <div>
        <div className="text-[11px] text-ink-2 mb-1">¿Cada cuánto te pagan?</div>
        <PayScheduleField value={draft.schedule} onChange={schedule => set({ schedule })} owner={owner} today={today} inputClass={inputClass} />
      </div>
      {draft.schedule.frequency === 'monthly' && (
        <label className="block text-[11px] text-ink-2">
          Tu semana de trabajo empieza el (para el overtime semanal)
          <select value={draft.weekStartsOn} onChange={e => set({ weekStartsOn: Number(e.target.value) })} className={inputClass} style={{ fontSize: '16px' }}>
            {DAY_NAMES.map((day, index) => (
              <option key={day} value={index}>{day} ({weekShortLabel(index)})</option>
            ))}
          </select>
        </label>
      )}
      <SwitchRow
        icon={<Timer className="h-4 w-4" />}
        title="Usar cronómetro"
        description={draft.timerEnabled ? 'Inicias y terminas cada turno con el cronómetro' : 'Sin cronómetro: anotas la entrada y la salida a mano'}
        checked={draft.timerEnabled}
        onChange={timerEnabled => set({ timerEnabled })}
      />
      <div>
        <div className="text-[11px] text-ink-2 mb-1">Qué registras en cada trabajo (además de las horas)</div>
        <div className="space-y-1">
          {trackOptions.map(option => (
            <label key={option.key} className="flex items-center gap-2 py-1 text-[14px] text-ink touch-manipulation">
              <input type="checkbox" checked={draft[option.key]} onChange={e => set({ [option.key]: e.target.checked })} className="h-4 w-4 accent-brand" />
              {option.label}
            </label>
          ))}
        </div>
      </div>
      <BreakFields draft={draft} onChange={set} />
      <label className="block text-[11px] text-ink-2">
        Correos para el reporte {words.adjective} (opcional)
        <input
          type="text"
          inputMode="email"
          value={draft.reportEmails}
          onChange={e => set({ reportEmails: e.target.value, ...(e.target.value.trim() ? {} : { autoSendReport: false }) })}
          placeholder="nomina@empresa.com, jefe@empresa.com"
          className={inputClass}
          style={{ fontSize: '16px' }}
        />
        <span className="mt-1 block text-[11px] text-ink-3">A estos correos se envía el PDF de cada {words.noun} con un toque. Sepáralos con comas.</span>
      </label>
      <label className="flex items-start gap-2 py-1 text-[14px] text-ink touch-manipulation">
        <input
          type="checkbox"
          checked={draft.autoSendReport}
          disabled={!draft.reportEmails.trim()}
          onChange={e => set({ autoSendReport: e.target.checked })}
          className="mt-0.5 h-4 w-4 accent-brand disabled:opacity-40"
        />
        <span>
          Enviar el reporte solo cada {words.noun}
          <span className="block text-[11px] text-ink-3">
            La mañana en que empieza {words.noun === 'mes' ? 'un mes nuevo' : `una ${words.noun} nueva`} sale el reporte {words.noun === 'mes' ? 'del' : 'de la'} que terminó, sin tocar nada.
          </span>
        </span>
      </label>
    </div>
  )
}

// ── Crear ─────────────────────────────────────────────────────────────────────

function CreateCompany({ onDone }: { readonly onDone: (error: string | null) => void }) {
  const [initial] = useState(() => draftFromCompany(undefined, getFloridaDateString()))
  const [details, setDetails] = useState(initial)
  const [rule, setRule] = useState(() => draftFromRule())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSave = async () => {
    setSaving(true)
    setError(null)
    const result = await sendJson('/api/companies', 'POST', { ...detailsBody(details, initial.schedule), rule: ruleBody(rule) })
    setSaving(false)
    if (result) setError(result)
    else onDone(null)
  }

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <div className={sectionTitle}>Datos</div>
        <DetailsFields draft={details} onChange={setDetails} owner={NEW_OWNER} />
      </section>
      <section className="space-y-2">
        <div className={sectionTitle}>Cómo te pagan</div>
        <RuleFields draft={rule} onChange={setRule} vehicleRates={details.trackVehicle} gratuities={details.trackVehicle && details.trackPayDetail} minHours={details.trackPayDetail} />
      </section>
      {error && <div className="text-[13px] text-[#dc2626] bg-[#fef2f2] border border-[#fecaca] py-2 px-3 rounded-lg">{error}</div>}
      <button type="button" onClick={handleSave} disabled={saving} className="w-full py-3 rounded-xl bg-brand-gradient text-white text-[14px] font-semibold disabled:opacity-50 touch-manipulation">
        {saving ? 'Creando...' : 'Crear compañía'}
      </button>
    </div>
  )
}

// ── Editar ────────────────────────────────────────────────────────────────────

function EditCompany({ company, autoSave, onChanged, onDeleted }: {
  readonly company: Company
  /** Sin botones Guardar: los datos y la tarifa se guardan al salir (volver o cerrar) */
  readonly autoSave: CompanyAutoSave
  readonly onChanged: () => void
  readonly onDeleted: () => void
}) {
  const today = getFloridaDateString()
  const currentRule = ruleFor(company, today)
  const savedSchedule = scheduleDraftOf(company, today)
  const [details, setDetails] = useState(() => draftFromCompany(company, today))
  const [rule, setRule] = useState(() => draftFromRule(currentRule))
  const [effectiveFrom, setEffectiveFrom] = useState(() => payPeriodOf(company, today).start)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)
  // Break en turnos ya registrados: desde qué día y el resultado
  const [breakFrom, setBreakFrom] = useState(() => payPeriodOf(company, today).start)
  const [breakMessage, setBreakMessage] = useState<{ error: boolean; text: string } | null>(null)
  // El break de arriba (aunque todavía no se haya guardado): se guarda antes de aplicarlo
  const savedBreak = breakRuleOf(details)
  const breakUnsaved = details.breakMinutes !== company.breakMinutes || details.breakAfterHours !== company.breakAfterHours

  const changeBreaks = async (apply: boolean) => {
    setBusy('breaks')
    setBreakMessage(null)
    try {
      if (breakUnsaved) {
        const error = await sendJson(`/api/companies/${company.id}`, 'PATCH', { breakMinutes: details.breakMinutes, breakAfterHours: details.breakAfterHours })
        if (error) {
          setBreakMessage({ error: true, text: error })
          return
        }
      }
      const res = await fetch(`/api/companies/${company.id}/breaks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: breakFrom, apply }),
      })
      const data = await res.json()
      if (!data.success) {
        setBreakMessage({ error: true, text: data.error || 'No se pudo aplicar' })
        return
      }
      const changed: number = data.data.changed
      setBreakMessage({
        error: false,
        text: changed === 0
          ? 'No había turnos que cambiar'
          : `${changed} turno${changed === 1 ? '' : 's'} ${apply ? 'con' : 'sin'} break · horas y montos recalculados`,
      })
      onChanged()
    } catch {
      setBreakMessage({ error: true, text: 'Error de conexión' })
    } finally {
      setBusy(null)
    }
  }

  const run = async (label: string, action: () => Promise<string | null>, success: string) => {
    setBusy(label)
    setMessage(null)
    const error = await action()
    setBusy(null)
    setMessage(error ? { error: true, text: error } : { error: false, text: success })
    if (!error) onChanged()
    return error
  }

  // Cambió la tarifa vigente (se borró una versión): si no la estabas editando, se toma la nueva
  const ruleKey = JSON.stringify(ruleShape(draftFromRule(currentRule)))
  const [baseRuleKey, setBaseRuleKey] = useState(ruleKey)
  if (baseRuleKey !== ruleKey) {
    setBaseRuleKey(ruleKey)
    if (JSON.stringify(ruleShape(rule)) === baseRuleKey) setRule(draftFromRule(currentRule))
  }

  // Qué cambió (datos y tarifa) y si se puede guardar al salir
  const body = detailsBody(details, savedSchedule)
  const detailChanges = changedParts(detailsBody(draftFromCompany(company, today), savedSchedule), body, DETAILS_CHANGE_FIELDS)
  const ruleChanges = changedParts(ruleShape(draftFromRule(currentRule)), ruleShape(rule), RULE_CHANGE_FIELDS)
  let blocked: string | null = null
  if (!details.name.trim()) blocked = 'Escribe el nombre de la compañía'
  else if (ruleChanges.length > 0 && !(Number.parseFloat(rule.hourlyRate) > 0)) blocked = 'Escribe la tarifa por hora'
  else if (ruleChanges.length > 0 && !effectiveFrom) blocked = 'Elige desde cuándo aplica la tarifa'
  usePublishExit(autoSave.exitRef, {
    changes: [...detailChanges, ...ruleChanges],
    blocked,
    draft: {
      id: company.id,
      details: detailChanges.length > 0 ? body : null,
      rule: ruleChanges.length > 0 ? { ...ruleBody(rule), effectiveFrom } : null,
    },
  })

  const deleteRule = (ruleId: string) => run('rule', () => sendJson(`/api/companies/${company.id}/rules?ruleId=${ruleId}`, 'DELETE'), 'Versión eliminada y trabajos recalculados')
  const toggleArchived = () => run('archive', () => sendJson(`/api/companies/${company.id}`, 'PATCH', { archived: !company.archived }), company.archived ? 'Compañía restaurada' : 'Compañía archivada')
  const deleteCompany = async () => {
    const error = await run('delete', () => sendJson(`/api/companies/${company.id}`, 'DELETE'), 'Compañía borrada')
    if (!error) onDeleted()
  }

  const rules = [...company.payRules].reverse()

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <div className={sectionTitle}>Datos</div>
        <DetailsFields draft={details} onChange={setDetails} owner={company} />
      </section>

      <section className="space-y-2">
        <div className={sectionTitle}>Break en turnos ya registrados</div>
        <div className="rounded-lg border border-ink/[0.16] p-3 space-y-3">
          <p className="text-[12px] leading-relaxed text-ink-2">
            {savedBreak
              ? `Descuenta ${describeBreak(savedBreak)} a los turnos que ya registraste, o quítaselo.`
              : 'Activa el break arriba para descontarlo de turnos anteriores. También puedes quitárselo a turnos que ya lo tienen.'}
          </p>
          <label className="block text-[11px] text-ink-2">
            Desde
            <input type="date" value={breakFrom} max={today} onChange={e => setBreakFrom(e.target.value)} className={inputClass} style={{ fontSize: '16px' }} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => changeBreaks(true)}
              disabled={busy !== null || !savedBreak || !breakFrom}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-brand py-2.5 text-[14px] font-semibold text-white disabled:opacity-40 touch-manipulation"
            >
              <Coffee className="h-4 w-4" />
              {busy === 'breaks' ? 'Aplicando...' : 'Descontar'}
            </button>
            <button
              type="button"
              onClick={() => changeBreaks(false)}
              disabled={busy !== null || !breakFrom}
              className="rounded-xl border border-ink/[0.16] py-2.5 text-[14px] font-semibold text-ink disabled:opacity-40 touch-manipulation"
            >
              Quitar break
            </button>
          </div>
          {breakMessage && (
            <div className={`text-[13px] py-2 px-3 rounded-lg border animate-fade-in ${breakMessage.error ? 'text-[#dc2626] bg-[#fef2f2] border-[#fecaca]' : 'text-emerald-700 bg-emerald-50 border-emerald-200'}`}>
              {breakMessage.text}
            </div>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <div className={sectionTitle}>Esquema de pago</div>
        <div className="rounded-lg border border-ink/[0.09] divide-y divide-ink/[0.09]">
          {rules.map(r => (
            <div key={r.id ?? r.effectiveFrom} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-ink">{describeRule(r, company.trackVehicle)}</div>
                {r.minHours !== null && <div className="text-[12px] text-ink">Garantiza {r.minHours} h por trabajo</div>}
                {r.gratuities.length > 0 && <div className="text-[12px] text-ink">Propina: {describeGratuities(r.gratuities)}</div>}
                <div className="text-[11px] text-ink-2">
                  {r.effectiveFrom === FIRST_RULE_DATE ? 'Desde el inicio' : `Desde ${formatKeyLong(r.effectiveFrom)}`}
                  {r === currentRule && ' · vigente'}
                </div>
              </div>
              {r.id && company.payRules.length > 1 && (
                <button type="button" onClick={() => deleteRule(r.id!)} disabled={busy !== null} aria-label="Eliminar versión" className="p-1.5 rounded-md text-ink-2 hover:text-[#dc2626] hover:bg-[#fef2f2] touch-manipulation">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="rounded-lg border border-brand p-3 space-y-3">
          <div className="text-[13px] font-semibold text-ink">Cambiar tarifa o esquema</div>
          <RuleFields draft={rule} onChange={setRule} vehicleRates={details.trackVehicle} gratuities={details.trackVehicle && details.trackPayDetail} minHours={details.trackPayDetail} />
          <label className="block text-[11px] text-ink-2">
            Aplica desde
            <input type="date" value={effectiveFrom} onChange={e => setEffectiveFrom(e.target.value)} className={inputClass} style={{ fontSize: '16px' }} />
          </label>
          <p className="text-[11px] text-ink-2">
            Al salir se guarda y los trabajos desde esa fecha se recalculan; las semanas anteriores conservan su tarifa. Si eliges una fecha que ya tiene versión, se reemplaza.
          </p>
        </div>
      </section>

      {message && (
        <div className={`text-[13px] py-2 px-3 rounded-lg border ${message.error ? 'text-[#dc2626] bg-[#fef2f2] border-[#fecaca]' : 'text-emerald-700 bg-emerald-50 border-emerald-200'}`}>
          {message.text}
        </div>
      )}

      <section className="space-y-2 border-t border-ink/[0.09] pt-4">
        <button type="button" onClick={toggleArchived} disabled={busy !== null} className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-ink/[0.16] text-[14px] font-semibold text-ink disabled:opacity-50 touch-manipulation">
          {company.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
          {company.archived ? 'Restaurar compañía' : 'Archivar (ocultarla sin perder su historial)'}
        </button>
        <button type="button" onClick={deleteCompany} disabled={busy !== null} className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-[14px] font-semibold text-[#dc2626] hover:bg-[#fef2f2] disabled:opacity-50 touch-manipulation">
          <Trash2 className="h-4 w-4" />
          Borrar (solo si no tiene trabajos)
        </button>
      </section>

      {/* Pegada abajo: qué se guarda al salir, o por qué no se guardó */}
      <div className="sticky bottom-0 -mx-4 -mb-4 border-t border-ink/[0.09] bg-white px-4 pb-4 pt-2">
        <AutoSaveBar
          changes={[...detailChanges, ...ruleChanges]}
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

function CompanyRow({ company, onOpen }: { readonly company: Company; readonly onOpen: () => void }) {
  const today = getFloridaDateString()
  return (
    <button type="button" onClick={onOpen} className={`w-full flex items-center gap-3 px-3 py-3 text-left hover:bg-ink/[0.03] touch-manipulation ${company.archived ? 'opacity-60' : ''}`}>
      <span className="h-3 w-3 rounded-full flex-shrink-0" style={{ backgroundColor: shownColor(company.color) }} />
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold text-ink truncate">
          {company.name}
          {company.archived && <span className="ml-1.5 text-[11px] font-normal text-ink-2">(archivada)</span>}
        </div>
        <div className="text-[12px] text-ink-2 truncate">
          {scheduleShortLabel(company, today)} · {describeRule(ruleFor(company, today), company.trackVehicle)}
        </div>
      </div>
      <ChevronRight className="h-4 w-4 text-ink-2 flex-shrink-0" />
    </button>
  )
}

/** Hoja para ver, crear y configurar las compañías del usuario. */
export function CompanyManager({ companies, onClose, onChanged, startCreating = false, editId }: CompanyManagerProps) {
  // Se abre solo al tocar "Configurar" o una compañía (nunca en el servidor), así que ya hay document
  const [view, setView] = useState<View>(() => {
    if (editId && companies.some(c => c.id === editId)) return { mode: 'edit', id: editId }
    return { mode: startCreating ? 'create' : 'list' }
  })

  const afterChange = async () => {
    await refreshCompanies()
    onChanged()
  }

  // Editar una compañía no tiene botones Guardar: al volver o cerrar se guarda lo cambiado
  const editExit = useSaveOnExit<CompanyPatch, string>({
    save: async (patch, parts) => {
      if (patch.details) {
        const error = await sendJson(`/api/companies/${patch.id}`, 'PATCH', patch.details)
        if (error) throw new Error(error)
      }
      if (patch.rule) {
        const error = await sendJson(`/api/companies/${patch.id}/rules`, 'PUT', patch.rule)
        if (error) {
          // Los datos sí quedaron: que se vean guardados
          if (patch.details) await afterChange()
          throw new Error(error)
        }
      }
      await afterChange()
      return patch.rule ? `${savedMessage(parts)} · trabajos recalculados` : savedMessage(parts)
    },
    onHide: patch => {
      const send = (url: string, method: string, body: unknown) => {
        fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: true })
          .catch(() => { /* al volver se guarda al salir */ })
      }
      if (patch.details) send(`/api/companies/${patch.id}`, 'PATCH', patch.details)
      if (patch.rule) send(`/api/companies/${patch.id}/rules`, 'PUT', patch.rule)
    },
  })
  // Lo que pidió salir (volver a la lista o cerrar), para "Salir sin guardar"
  const pendingRef = useRef<(() => void) | null>(null)
  const leaveEdit = (next: () => void) => {
    if (view.mode !== 'edit') { next(); return }
    pendingRef.current = next
    void editExit.leave(message => {
      if (message) notify(message)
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

  const editing = view.mode === 'edit' ? companies.find(c => c.id === view.id) : undefined
  let title = 'Compañías'
  if (view.mode === 'create') title = 'Nueva compañía'
  else if (editing) title = editing.name

  return createPortal(
    <dialog open aria-label="Compañías" className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center w-full h-full max-w-none max-h-none m-0 p-0 bg-transparent border-0">
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-black/50" onClick={dismiss} />
      <div className="relative bg-white w-full max-w-lg rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[88dvh]">
        <div className="flex items-center gap-2 px-4 pt-4 pb-3 border-b border-ink/[0.09]">
          {view.mode !== 'list' && (
            <button type="button" onClick={backToList} disabled={editExit.saving} aria-label="Volver" className="p-1.5 rounded-lg text-ink-2 hover:bg-ink/[0.08]">
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <h2 className="flex-1 text-[16px] font-bold text-ink truncate">{title}</h2>
          <button type="button" onClick={dismiss} disabled={editExit.saving} aria-label="Cerrar" className="p-2 rounded-xl bg-ink/[0.06] text-ink-2 hover:bg-ink/[0.12]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4">
          {view.mode === 'list' && (
            <div className="space-y-3">
              <p className="text-[13px] text-ink-2">
                Cada compañía tiene su frecuencia de pago (semanal, quincenal o mensual), su tarifa (con overtime si aplica) y los datos que registras en cada trabajo.
              </p>
              <div data-guide="company-edit" className="rounded-xl border border-ink/[0.09] divide-y divide-ink/[0.09] overflow-hidden">
                {companies.map(company => (
                  <CompanyRow key={company.id} company={company} onOpen={() => { setFromList(true); setView({ mode: 'edit', id: company.id }) }} />
                ))}
              </div>
              <button type="button" onClick={() => setView({ mode: 'create' })} className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-dashed border-brand text-[14px] font-semibold text-ink hover:bg-ink/[0.04] touch-manipulation">
                <Plus className="h-4 w-4" />
                Nueva compañía
              </button>
            </div>
          )}
          {view.mode === 'create' && (
            <CreateCompany onDone={async () => { await afterChange(); setView({ mode: 'list' }) }} />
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
              onChanged={afterChange}
              onDeleted={() => { editExit.discard(() => setView({ mode: 'list' })) }}
            />
          )}
        </div>
      </div>
    </dialog>,
    document.body
  )
}
