'use client'

import { useState } from 'react'
import { Car, ChevronDown, Handshake, KeyRound, Lightbulb, Plus, Trash2, UserRound } from 'lucide-react'
import {
  chargeKey, defaultPlan, FARE_LIMITS, FARE_ROLES, fareSettingsProblem, hasDriverPay, percentLabel, type FareRole, type FareSettings, type PlanLine,
} from '@/lib/fare-share'
import { PAY_ACCENT } from '../payment/shared'
import { Notice, parseAmount, Segmented } from './shared'

// Configuración de una compañía que paga un % de cada viaje: tu caso (chofer
// de la compañía, dueño del vehículo con o sin chofer, o chofer de un dueño) y
// los porcentajes.

const ROLE_ICONS: Record<FareRole, React.ReactNode> = {
  driver: <Car className="h-5 w-5" />,
  owner: <KeyRound className="h-5 w-5" />,
  hired: <Handshake className="h-5 w-5" />,
}

/** Título y explicación de tus porcentajes según quién te paga */
const PLAN_TEXT: Record<FareRole, { title: string; subtitle: string }> = {
  driver: { title: 'Tus porcentajes', subtitle: 'Qué % de cada línea de la tarifa te toca' },
  owner: { title: 'Lo que la compañía te paga a ti', subtitle: 'Qué % de cada línea de la tarifa te toca' },
  hired: { title: 'Tus porcentajes', subtitle: 'Qué % de cada línea de la tarifa te toca' },
}

/** Quién le paga al chofer la propina, gasolina y peajes (dueño con chofer o chofer de un dueño) */
function ExtrasPayer({ value, onChange }: { readonly value: FareSettings; readonly onChange: (value: FareSettings) => void }) {
  const hired = value.role === 'hired'
  let help: string
  if (value.companyPaysExtras) {
    help = hired
      ? 'El dueño te paga tu % del Flat Rate y la compañía te paga lo demás directo.'
      : 'Tú le pagas solo su % del Flat Rate; la compañía le paga lo demás directo.'
  } else {
    help = hired ? 'El dueño te paga todo lo tuyo.' : 'Tú le pagas todo lo suyo: su % del Flat Rate, la propina, la gasolina y los peajes.'
  }
  return (
    <div className="space-y-1.5">
      <div className="text-[12px] font-semibold text-[#37352f]">
        {hired ? '¿Quién te paga la propina, gasolina y peajes?' : '¿Quién le paga a tu chofer la propina, gasolina y peajes?'}
      </div>
      <Segmented
        label="Quién paga la propina, gasolina y peajes del chofer"
        value={value.companyPaysExtras ? 'company' : 'owner'}
        options={[{ value: 'company', label: 'La compañía' }, { value: 'owner', label: hired ? 'El dueño' : 'Yo' }]}
        onChange={payer => onChange({ ...value, companyPaysExtras: payer === 'company' })}
      />
      <p className="text-[12px] text-[#787774]">{help}</p>
    </div>
  )
}

const samePlan = (a: readonly PlanLine[], b: readonly PlanLine[]) => JSON.stringify(a) === JSON.stringify(b)

/** Porcentajes válidos: cada línea con nombre, de 0 a 100 y sin repetir */
export function planIsValid(plan: readonly PlanLine[]): boolean {
  if (plan.length === 0 || plan.length > FARE_LIMITS.lines) return false
  const keys = plan.map(line => chargeKey(line.label))
  return plan.every((line, i) => keys[i] && line.percent >= 0 && line.percent <= 100) && new Set(keys).size === keys.length
}

/** Se puede guardar: cada lista bien escrita y tus % y los de tu chofer cuadran (como lo revisa el servidor) */
export function fareSettingsValid(settings: FareSettings): boolean {
  return planIsValid(settings.plan) && (!settings.hasDriver || planIsValid(settings.driverPlan)) && fareSettingsProblem(settings) === null
}

interface DraftLine { label: string; percent: string }

// Un % a medio escribir (vacío) llega como -1: se muestra vacío
const linesOf = (plan: readonly PlanLine[]): DraftLine[] => plan.map(line => ({ label: line.label, percent: line.percent < 0 ? '' : String(line.percent) }))
const planOf = (lines: readonly DraftLine[]): PlanLine[] =>
  lines.map(line => ({ label: line.label.replaceAll(/\s+/g, ' ').trim(), percent: Math.min(100, Math.max(0, parseAmount(line.percent) ?? -1)) }))

// ── % del Flat Rate ───────────────────────────────────────────────────────────

const FLAT_RATE = 'Flat Rate'
const FLAT_RATE_KEY = chargeKey(FLAT_RATE)

/** El % del Flat Rate en unos porcentajes (null si no está) */
export function flatRatePercent(plan: readonly PlanLine[]): number | null {
  return plan.find(line => chargeKey(line.label) === FLAT_RATE_KEY)?.percent ?? null
}

/** Los porcentajes con este % del Flat Rate (la línea se agrega si no está) */
export function withFlatRatePercent(plan: readonly PlanLine[], percent: number): PlanLine[] {
  if (flatRatePercent(plan) === null) return [{ label: FLAT_RATE, percent }, ...plan]
  return plan.map(line => (chargeKey(line.label) === FLAT_RATE_KEY ? { ...line, percent } : line))
}

const percentText = (percent: number | null) => (percent === null || percent < 0 ? '' : String(percent))
/** Lo escrito como porcentaje; -1 si no es un % de 0 a 100 (no deja guardar) */
const typedPercent = (text: string) => {
  const n = parseAmount(text)
  return n === null || n < 0 || n > 100 ? -1 : n
}

function PercentField({ label, percent, onChange }: { readonly label: string; readonly percent: number | null; readonly onChange: (percent: number) => void }) {
  const [text, setText] = useState(() => percentText(percent))
  // Si el % cambia desde otro lado (los porcentajes completos o el caso), se muestra
  const [shown, setShown] = useState(percent)
  if (percent !== shown) {
    setShown(percent)
    if (typedPercent(text) !== percent) setText(percentText(percent))
  }
  const invalid = percent !== null && percent < 0
  return (
    <label className="block min-w-0 text-[12px] font-semibold text-[#37352f]">
      {label}
      <span className="relative mt-1 block">
        <input
          type="number"
          inputMode="decimal"
          min="0"
          max="100"
          step="0.01"
          value={text}
          onChange={e => { setText(e.target.value); onChange(typedPercent(e.target.value)) }}
          placeholder="0"
          className={`w-full rounded-lg border bg-white py-2.5 pl-3 pr-8 font-bold tabular-nums text-[#37352f] focus:outline-none ${invalid ? 'border-red-300 focus:border-red-500' : 'border-[rgba(55,53,47,0.16)] focus:border-[#37352f]'}`}
          style={{ fontSize: '20px' }}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[15px] font-semibold text-[#9b9a97]">%</span>
      </span>
    </label>
  )
}

/**
 * El % del Flat Rate de cada chofer, a la vista junto a "¿Cómo te paga?". Es
 * lo que cambia de chofer a chofer; las demás líneas siguen en los porcentajes.
 */
export function FlatRateFields({ value, onChange }: { readonly value: FareSettings; readonly onChange: (value: FareSettings) => void }) {
  const withDriver = value.role === 'owner' && value.hasDriver
  const mine = flatRatePercent(value.plan)
  const driver = withDriver ? flatRatePercent(value.driverPlan) : null
  let label = 'Tu %'
  if (value.role === 'owner') label = 'Te paga la compañía'
  else if (value.role === 'hired') label = 'Te paga el dueño'

  const share = (percent: number | null) => (percent !== null && percent >= 0 ? `$${percent.toFixed(2).replace(/\.00$/, '')}` : null)
  const parts = [share(mine) && `te tocan ${share(mine)}`, driver !== null && share(driver) && `a tu chofer ${share(driver)}`].filter(Boolean)
  const badPercent = (mine !== null && mine < 0) || (driver !== null && driver < 0)
  // Falta el Flat Rate o el chofer recibiría más que tú: no deja guardar
  const problem = badPercent ? 'Escribe un % de 0 a 100.' : fareSettingsProblem(value)
  let help = 'Escribe el % que te pagan del Flat Rate de cada viaje.'
  if (problem) help = problem.endsWith('.') ? problem : `${problem}.`
  else if (parts.length > 0) help = `Ej: de un Flat Rate de $100, ${parts.join(' y ')}.`

  return (
    <div className="mt-2 rounded-xl border px-3 py-3" style={{ borderColor: 'rgba(46,117,204,0.35)', backgroundColor: 'rgba(46,117,204,0.04)' }}>
      <div className="mb-1.5 text-[12px] font-semibold" style={{ color: PAY_ACCENT }}>% del Flat Rate</div>
      <div className={`grid gap-3 ${withDriver ? 'grid-cols-2' : 'grid-cols-1'}`}>
        <PercentField label={label} percent={mine} onChange={percent => onChange({ ...value, plan: withFlatRatePercent(value.plan, percent) })} />
        {withDriver && (
          <PercentField label="Le pagas a tu chofer" percent={driver} onChange={percent => onChange({ ...value, driverPlan: withFlatRatePercent(value.driverPlan, percent) })} />
        )}
      </div>
      <p role={problem ? 'alert' : undefined} className={`mt-1.5 text-[12px] ${problem ? 'font-medium text-red-600' : 'text-[#787774]'}`}>{help}</p>
    </div>
  )
}

function PlanEditor({ title, subtitle, plan, onChange }: {
  readonly title: string
  readonly subtitle: string
  readonly plan: readonly PlanLine[]
  readonly onChange: (plan: PlanLine[]) => void
}) {
  const [open, setOpen] = useState(false)
  // Lo que se escribe (el porcentaje puede quedar vacío mientras se escribe)
  const [lines, setLines] = useState<DraftLine[]>(() => linesOf(plan))
  // Si los porcentajes cambian desde afuera (el % del Flat Rate), se muestran
  const [shown, setShown] = useState(plan)
  if (plan !== shown) {
    setShown(plan)
    if (!samePlan(planOf(lines), plan)) setLines(linesOf(plan))
  }
  // La línea recién agregada recibe el cursor
  const [added, setAdded] = useState(false)

  const commit = (next: DraftLine[]) => {
    setLines(next)
    onChange(planOf(next))
  }
  const update = (i: number, patch: Partial<DraftLine>) => commit(lines.map((line, j) => (j === i ? { ...line, ...patch } : line)))
  const valid = planIsValid(plan)
  const summary = plan.slice(0, 3).map(line => `${line.label} ${percentLabel(line.percent)}`).join(' · ')
  // La línea del Flat Rate es la del campo de arriba: no se quita ni se renombra (solo cambia su %)
  const linkedIndex = lines.findIndex(line => chargeKey(line.label) === FLAT_RATE_KEY)

  return (
    <div className={`rounded-xl border ${valid ? 'border-[rgba(55,53,47,0.16)]' : 'border-red-300'}`}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex w-full items-center gap-3 px-3 py-2.5 text-left touch-manipulation">
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-[#37352f]">{title}</span>
          <span className="block truncate text-[12px] text-[#787774]">{open ? subtitle : `${summary}${plan.length > 3 ? ` · +${plan.length - 3}` : ''}`}</span>
        </span>
        <span className="flex flex-shrink-0 items-center gap-1 text-[12px] font-semibold" style={{ color: PAY_ACCENT }}>
          {open ? 'Listo' : 'Ajustar'}
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {open && (
        <div className="space-y-2 border-t border-[rgba(55,53,47,0.09)] px-3 py-3 animate-fade-in">
          {lines.map((line, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={line.label}
                maxLength={FARE_LIMITS.label}
                onChange={e => update(i, { label: e.target.value })}
                readOnly={i === linkedIndex}
                placeholder="Ej: Flat Rate"
                aria-label="Línea de la tarifa"
                autoFocus={added && i === lines.length - 1}
                className={`min-w-0 flex-1 rounded-lg border border-[rgba(55,53,47,0.16)] px-2.5 py-2 focus:border-[#37352f] focus:outline-none ${i === linkedIndex ? 'bg-[rgba(55,53,47,0.04)] font-semibold text-[#37352f]' : 'text-[#37352f]'}`}
                style={{ fontSize: '16px' }}
              />
              <span className="relative w-24 flex-shrink-0">
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max="100"
                  step="0.01"
                  value={line.percent}
                  onChange={e => update(i, { percent: e.target.value })}
                  aria-label={`Porcentaje de ${line.label || 'la línea'}`}
                  className="w-full rounded-lg border border-[rgba(55,53,47,0.16)] py-2 pl-2.5 pr-7 text-right tabular-nums text-[#37352f] focus:border-[#37352f] focus:outline-none"
                  style={{ fontSize: '16px' }}
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[13px] text-[#9b9a97]">%</span>
              </span>
              {i === linkedIndex ? (
                <span className="w-8 flex-shrink-0" aria-hidden="true" />
              ) : (
                <button type="button" onClick={() => commit(lines.filter((_, j) => j !== i))} aria-label={`Quitar ${line.label || 'línea'}`} className="flex-shrink-0 rounded-lg p-2 text-[#9b9a97] hover:bg-red-50 hover:text-red-600">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
          {linkedIndex >= 0 && (
            <p className="text-[12px] text-[#787774]">El % del Flat Rate es el mismo del campo de arriba: si cambias uno, cambia el otro.</p>
          )}
          {lines.length < FARE_LIMITS.lines && (
            <button type="button" onClick={() => { setAdded(true); commit([...lines, { label: '', percent: '0' }]) }} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-semibold hover:bg-[rgba(46,117,204,0.06)]" style={{ color: PAY_ACCENT }}>
              <Plus className="h-4 w-4" /> Agregar línea
            </button>
          )}
          {!valid && <p className="text-[12px] text-red-600">Cada línea necesita un nombre distinto y un porcentaje de 0 a 100.</p>}
        </div>
      )}
    </div>
  )
}

export function FareSetup({ value, onChange }: { readonly value: FareSettings; readonly onChange: (value: FareSettings) => void }) {
  const setRole = (role: FareRole) => {
    if (role === value.role) return
    // Si no tocó los porcentajes, se ponen los comunes del otro caso
    const plan = samePlan(value.plan, defaultPlan(value.role)) ? defaultPlan(role) : value.plan
    onChange({ ...value, role, plan, hasDriver: role === 'owner' ? value.hasDriver : false })
  }

  return (
    <div className="space-y-3">
      <div className="text-[12px] font-semibold text-[#37352f]">¿Cuál es tu caso?</div>
      <div className="grid gap-2" role="radiogroup" aria-label="Tu caso">
        {FARE_ROLES.map(role => {
          const active = value.role === role.value
          return (
            <button
              key={role.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setRole(role.value)}
              className={`flex items-center gap-3 rounded-xl border px-3 py-3 text-left transition-all touch-manipulation ${active ? 'border-transparent ring-2' : 'border-[rgba(55,53,47,0.16)] hover:bg-[rgba(55,53,47,0.03)]'}`}
              style={active ? { ['--tw-ring-color' as string]: PAY_ACCENT, backgroundColor: 'rgba(46,117,204,0.06)' } : undefined}
            >
              <span className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl ${active ? 'text-white' : 'bg-[rgba(55,53,47,0.06)] text-[#37352f]'}`} style={active ? { backgroundColor: PAY_ACCENT } : undefined}>
                {ROLE_ICONS[role.value]}
              </span>
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold text-[#37352f]">{role.label}</span>
                <span className="block text-[12px] text-[#787774]">{role.help}</span>
              </span>
            </button>
          )
        })}
      </div>

      {value.role === 'owner' && (
        <button
          type="button"
          role="switch"
          aria-checked={value.hasDriver}
          onClick={() => onChange({ ...value, hasDriver: !value.hasDriver })}
          className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors touch-manipulation ${value.hasDriver ? 'border-[#37352f] bg-[rgba(55,53,47,0.02)]' : 'border-[rgba(55,53,47,0.16)]'}`}
        >
          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-[rgba(55,53,47,0.06)] text-[#37352f]">
            <UserRound className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-[#37352f]">Tengo un chofer</span>
            <span className="block text-[12px] text-[#787774]">Maneja tu vehículo y tú le pagas un % de cada viaje que haga</span>
          </span>
          <span className={`relative h-6 w-11 flex-shrink-0 rounded-full transition-colors ${value.hasDriver ? 'bg-[#37352f]' : 'bg-[rgba(55,53,47,0.2)]'}`}>
            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${value.hasDriver ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
          </span>
        </button>
      )}

      {hasDriverPay(value) && <ExtrasPayer value={value} onChange={onChange} />}

      <PlanEditor
        key={`me-${value.role}`}
        title={PLAN_TEXT[value.role].title}
        subtitle={PLAN_TEXT[value.role].subtitle}
        plan={value.plan}
        onChange={plan => onChange({ ...value, plan })}
      />
      {value.role === 'owner' && value.hasDriver && (
        <PlanEditor
          key="driver"
          title="Lo que le toca a tu chofer"
          subtitle="Qué % de cada línea le toca a tu chofer"
          plan={value.driverPlan}
          onChange={driverPlan => onChange({ ...value, driverPlan })}
        />
      )}
      <Notice icon={<Lightbulb className="h-4 w-4" style={{ color: PAY_ACCENT }} />}>
        {value.role === 'hired'
          ? '¿No sabes los porcentajes? Pídeselos al dueño o déjalos así: al subir tu primer reporte de pago, la app te propone los del reporte.'
          : '¿No sabes los porcentajes? Déjalos así: al subir tu primer reporte de pago, la app te propone los que usa la compañía.'}
      </Notice>
    </div>
  )
}
