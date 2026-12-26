'use client'

import { useState } from 'react'
import { Car, Check, ChevronDown, ChevronRight, Fuel, Loader2, TriangleAlert } from 'lucide-react'
import { gallonsLabel, pricePerGallonLabel, tankLevelLabel, tipsParam, type FuelPeriod, type TankInfo } from '@/lib/fuel'
import { basisLabel, type FillMismatch, type JobFuel, type TankCycle, type TankFill, type VehicleSource } from '@/lib/fuel-tanks'
import { formatKeyShort } from '@/lib/report-format'
import { sinceLabel } from '@/lib/vehicle'
import { formatHM } from '@/lib/display'
import { formatCurrency } from '@/lib/utils'
import { useTipsView } from '@/hooks/useTipsView'
import { useFetchData } from '../payment/data'
import { JobWindow, type JobRef } from '../JobWindow'
import { formatTimeValue } from '../TimeField'
import { SubsidyCompare, WITH_FUEL_PAY, WITHOUT_FUEL_PAY } from './SubsidyCompare'
import { VehicleRow } from './VehicleRow'
import { FUEL_BADGE, FUEL_CARD } from './theme'

// Gasolina por trabajo, de un llenado al siguiente: cuánto se llevó la
// gasolina de lo que ganaste en cada trabajo. El tanque actual se estima con
// el anterior hasta que se vuelve a llenar. Tocar un trabajo lo abre (en su
// modo y con su compañía) y al cerrarlo sigues en la lista.

interface TanksData {
  cycles: TankCycle[]
  hasFills: boolean
  /** Ya anotó algún llenado del vehículo que usa */
  currentHasFills: boolean
  sources: VehicleSource[]
  tank: TankInfo
}

/** "jue 3 dic 9:14 PM", y "(aguja en ⅝)" si fue a medias */
function fillLabel(fill: TankFill): string {
  const when = `${formatKeyShort(fill.date)}${fill.time ? ` ${formatTimeValue(fill.time)}` : ''}`
  return fill.level === null ? when : `${when} (aguja en ${tankLevelLabel(fill.level)})`
}

const SOURCE_GROUPS = [
  { kind: 'payment', label: 'Por Pago' },
  { kind: 'hourly', label: 'Por Hora' },
] as const

/** Qué compañías usan tu vehículo (sus trabajos cuentan en la gasolina) */
function VehicleSources({ sources, onChanged }: { readonly sources: VehicleSource[]; readonly onChanged: () => void }) {
  const [overrides, setOverrides] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (sources.length === 0) return null

  const toggle = async (source: VehicleSource, next: boolean) => {
    const key = `${source.kind}:${source.id}`
    setBusy(key)
    setError(null)
    setOverrides(prev => ({ ...prev, [key]: next }))
    try {
      const res = await fetch('/api/fuel/vehicle', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: source.kind, id: source.id, usesVehicle: next }),
      })
      const json = await res.json().catch(() => null) as { success?: boolean; error?: string } | null
      if (!json?.success) throw new Error(json?.error || 'No se pudo guardar')
      onChanged()
    } catch (e) {
      setOverrides(prev => ({ ...prev, [key]: !next }))
      setError(e instanceof Error ? e.message : 'No se pudo guardar')
    } finally {
      setBusy(null)
    }
  }

  const chip = (source: VehicleSource) => {
    const key = `${source.kind}:${source.id}`
    const on = overrides[key] ?? source.usesVehicle
    return (
      <button
        key={key}
        type="button"
        role="switch"
        aria-checked={on}
        disabled={busy !== null}
        onClick={() => toggle(source, !on)}
        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold transition-colors disabled:opacity-60 touch-manipulation ${on ? 'bg-brand-gradient text-white' : 'bg-ink/[0.06] text-ink-2 hover:bg-ink/[0.1]'}`}
      >
        {busy === key ? <Loader2 className="h-3 w-3 animate-spin" /> : on ? <Check className="h-3 w-3" /> : <span className="h-2 w-2 rounded-full" style={{ backgroundColor: source.color }} />}
        {source.name}
      </button>
    )
  }
  // Con compañías en los dos modos, cada grupo lleva su nombre (puede haber nombres repetidos)
  const groups = SOURCE_GROUPS
    .map(group => ({ ...group, items: sources.filter(s => s.kind === group.kind) }))
    .filter(group => group.items.length > 0)

  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">Trabajos con tu vehículo</div>
      {groups.map(group => (
        <div key={group.kind} className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {groups.length > 1 && <span className="w-[62px] flex-shrink-0 text-[11px] text-ink-3">{group.label}</span>}
          {group.items.map(chip)}
        </div>
      ))}
      {error && <p className="mt-1 text-[12px] text-red-600">{error}</p>}
    </div>
  )
}

function JobRow({ fuel, unpriced, onOpen }: { readonly fuel: JobFuel; readonly unpriced: boolean; readonly onOpen: (job: JobRef) => void }) {
  const { job } = fuel
  const approx = fuel.estimated || fuel.gauge ? '≈ ' : ''
  // Con lo que la compañía pagó para gasolina: se ve sin y con ese subsidio
  const subsidized = fuel.fuelBack > 0 && !unpriced
  const detail = [
    formatKeyShort(job.date),
    job.jobNumber ? job.companyName : null,
    job.miles ? `${job.miles} mi` : formatHM(Math.round(job.hours * 3600)),
  ].filter(Boolean).join(' · ')
  return (
    <button
      type="button"
      onClick={() => onOpen({ mode: job.kind, id: job.id })}
      className="flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors hover:bg-ink/[0.04] active:bg-ink/[0.07] touch-manipulation"
    >
      <span className="mt-1.5 h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: job.companyColor ?? '#9b9a97' }} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-semibold text-ink">
          {job.jobNumber ? <span className="font-mono">#{job.jobNumber}</span> : (job.companyName ?? 'Trabajo')}
        </div>
        <div className="truncate text-[12px] tabular-nums text-ink-2">{detail} · ganaste {formatCurrency(job.earned)}</div>
        {subsidized && (
          <div className="text-[11px] leading-snug tabular-nums text-ink-2">
            {WITHOUT_FUEL_PAY} <b className="font-semibold text-ink">{approx}{formatCurrency(fuel.cost)}</b> · te pagan {formatCurrency(job.fuelBack)}
          </div>
        )}
      </div>
      {unpriced ? (
        <span className="flex-shrink-0 text-[12px] text-ink-3">Por calcular</span>
      ) : (
        <div className="flex-shrink-0 text-right">
          {subsidized && <div className="ml-auto max-w-[7.5rem] text-[10px] font-semibold uppercase leading-tight tracking-wide text-emerald-700">{WITH_FUEL_PAY}</div>}
          <div className="text-[14px] font-bold tabular-nums text-ink">{approx}{formatCurrency(fuel.net)}</div>
          {fuel.gallons !== null && <div className="text-[11px] tabular-nums text-ink-2">{gallonsLabel(fuel.gallons)}</div>}
        </div>
      )}
      {/* Se abre al tocarlo */}
      <ChevronRight className="mt-1 h-4 w-4 flex-shrink-0 self-center text-ink-3" aria-hidden />
    </button>
  )
}

/** "lleno" o "aguja en ¾" */
const levelText = (fill: TankFill) => (fill.level === null ? 'lleno' : `aguja en ${tankLevelLabel(fill.level)}`)

/** De qué gasolina salió la de un tanque cerrado (la del llenado que lo abrió) y, con la aguja, la cuenta */
function closedSource(cycle: TankCycle): string {
  const { levels, to, opening, gallons, fromLater } = cycle
  const day = formatKeyShort(cycle.from.date)
  const price = cycle.pricePerGallon !== null ? `, a ${pricePerGallonLabel(cycle.pricePerGallon)}` : ''
  const later = fromLater > 0 ? ` y ${gallonsLabel(fromLater)} de lo que echaste después` : ''
  let origin: string
  if (cycle.from.level === null) {
    const ticket = `${formatCurrency(opening.total)}${opening.gallons !== null ? ` · ${gallonsLabel(opening.gallons)}` : ''}`
    // Se gastó más de lo que entró ese día: también la que ya tenía el tanque
    const leftover = gallons !== null && opening.gallons !== null && gallons - fromLater > opening.gallons ? ' y la que ya tenía el tanque' : ''
    origin = `Gastaste la gasolina que echaste el ${day} (${ticket})${leftover}${later}${price}: con ella hiciste estos trabajos.`
  } else {
    origin = `Gastaste la gasolina que había en el tanque desde el ${day}${later}${price}.`
  }
  if (!cycle.gauge) return origin
  const measure = levels && to
    ? `Con la aguja: había ${gallonsLabel(levels.before)} (${levelText(cycle.from)}), después echaste ${gallonsLabel(levels.bought)} y quedaron ≈ ${gallonsLabel(levels.after)} (${levelText(to)}): se gastaron ≈ ${gallonsLabel(gallons ?? 0)}.`
    : 'Medido con la aguja: lo que había, más lo que echaste, menos lo que quedó.'
  return `${origin} ${measure} Es aproximado; cuadra exacto cuando llenes el tanque.`
}

/** Un "lleno" que no cuadra con la aguja de antes: se pide revisar ese ticket */
function MismatchNotice({ mismatch, fill }: { readonly mismatch: FillMismatch; readonly fill: TankFill }) {
  const approxGallons = (gallons: number) => gallonsLabel(Math.round(gallons * 10) / 10)
  return (
    <div className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-snug text-amber-900 ring-1 ring-amber-200">
      <TriangleAlert className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
      <span>
        <b className="font-semibold">¿Llenaste el tanque el {fillLabel(fill)}?</b> Entraron {approxGallons(mismatch.gallons)}, pero con la aguja en {tankLevelLabel(mismatch.needle.level ?? 0)} el {formatKeyShort(mismatch.needle.date)} faltaban ≈ {approxGallons(mismatch.missing)} para llenarlo. Si no lo llenaste, toca ese ticket arriba y elige «Solo una parte»: este tanque saldrá bien.
      </span>
    </div>
  )
}

interface TankCardProps {
  readonly cycle: TankCycle
  readonly open: boolean
  readonly onToggle: () => void
  /** Tiene varios vehículos: cada tanque dice de cuál es */
  readonly showVehicle: boolean
  /** Abre uno de sus trabajos */
  readonly onOpenJob: (job: JobRef) => void
}

function TankCard({ cycle, open, onToggle, showVehicle, onOpenJob }: TankCardProps) {
  // El último tanque de un vehículo que ya no usa: no es el actual, pero aún no se vuelve a llenar
  const ended = cycle.to === null && cycle.endedAt !== null
  const current = cycle.to === null && !ended
  const bases = [...new Set(cycle.jobs.map(f => f.basis))]
  let title: string
  if (ended) title = `${fillLabel(cycle.from)} → lo dejaste de usar el ${sinceLabel(cycle.endedAt!)}`
  else if (current) title = `Tanque actual · desde ${fillLabel(cycle.from)}`
  else title = `${fillLabel(cycle.from)} → ${fillLabel(cycle.to!)}`
  let summary: string
  if (ended) summary = `≈ ${formatCurrency(cycle.cost)}${cycle.pricePerGallon !== null ? `, a ${pricePerGallonLabel(cycle.pricePerGallon)}` : ''}. Los galones se calculan con el tanque anterior; salen exactos si lo vuelves a usar y lo llenas.`
  else if (current && cycle.unpriced) summary = 'Se calcula cuando lo llenes o marques la aguja'
  else if (current && cycle.jobs.length === 0) summary = cycle.pricePerGallon !== null ? `La gasolina del tanque te salió a ${pricePerGallonLabel(cycle.pricePerGallon)}` : 'Aún sin gasto'
  else if (current) summary = `≈ ${formatCurrency(cycle.cost)} hasta ahora${cycle.pricePerGallon !== null ? `, a ${pricePerGallonLabel(cycle.pricePerGallon)}` : ''}. Los galones se calculan con el tanque anterior; salen exactos cuando lo vuelvas a llenar.`
  else summary = `Gasolina gastada: ${[`${cycle.gauge ? '≈ ' : ''}${formatCurrency(cycle.cost)}`, cycle.gallons !== null ? gallonsLabel(cycle.gallons) : null, cycle.pricePerGallon !== null ? pricePerGallonLabel(cycle.pricePerGallon) : null].filter(Boolean).join(' · ')}`
  // Todo lo ganado, con lo que pagaron para gasolina
  const grossEarned = Math.round((cycle.earned + cycle.fuelBack) * 100) / 100
  // Con lo que pagaron para gasolina: la gasolina entera y lo que te costó a ti, lado a lado
  const subsidized = cycle.fuelBack > 0 && !cycle.unpriced

  return (
    <div>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-2 px-4 py-3 text-left hover:bg-ink/[0.03] touch-manipulation">
        {open ? <ChevronDown className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-3" /> : <ChevronRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-ink-3" />}
        <div className="min-w-0 flex-1">
          {showVehicle && cycle.vehicle && (
            <div className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-ink-3">
              <Car className="h-3 w-3" /> {cycle.vehicle.name ?? 'Vehículo sin nombre'}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1.5 text-[14px] font-semibold text-ink">
            {title}
            {cycle.to === null && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">ESTIMADO</span>}
            {cycle.gauge && <span className="rounded-full bg-ink/[0.08] px-1.5 py-0.5 text-[10px] font-bold text-ink-2">CON LA AGUJA</span>}
          </div>
          <div className={`text-[12px] leading-snug tabular-nums ${cycle.to === null ? 'text-ink-2' : 'font-semibold text-ink'}`}>{summary}</div>
          {cycle.to !== null && <p className="text-[12px] leading-snug tabular-nums text-ink-2">{closedSource(cycle)}</p>}
          {cycle.mismatch && cycle.to && <MismatchNotice mismatch={cycle.mismatch} fill={cycle.to} />}
          {/* Lo echado sin llenar el tanque: se suma al tanque cuando se vuelva a llenar */}
          {cycle.topUp && (
            <div className="text-[12px] leading-snug tabular-nums text-ink-2">
              Echaste a medias <b className="font-semibold text-ink">{formatCurrency(cycle.topUp.total)}</b>
              {cycle.topUp.gallons !== null && ` · ${gallonsLabel(cycle.topUp.gallons)}`} sin marcar la aguja: se suma cuando lo llenes o la marques
            </div>
          )}
          <div className="text-[12px] tabular-nums text-ink-2">
            {cycle.jobs.length === 0 ? 'Sin trabajos en este tanque' : `${cycle.jobs.length} ${cycle.jobs.length === 1 ? 'trabajo' : 'trabajos'} · ganaste ${formatCurrency(grossEarned)}`}
          </div>
          {subsidized && (
            <div className="mt-2">
              <SubsidyCompare cost={cycle.cost} net={cycle.net} estimated={cycle.to === null || cycle.gauge} />
            </div>
          )}
        </div>
      </button>
      {open && cycle.jobs.length > 0 && (
        <div className="border-t border-ink/[0.06] bg-ink/[0.015]">
          {cycle.jobs.map(fuel => <JobRow key={`${fuel.job.kind}:${fuel.job.id}`} fuel={fuel} unpriced={cycle.unpriced} onOpen={onOpenJob} />)}
          {!cycle.unpriced && (
            <p className="px-4 pb-2.5 text-[11px] text-ink-3">
              La gasolina del tanque se repartió entre sus trabajos {bases.map(basisLabel).join(' y ')}.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

interface FuelTanksProps {
  readonly period: FuelPeriod
  /** Un día del periodo que se ve */
  readonly date: string
  /** Cambia cuando se guarda o borra un ticket */
  readonly refresh: number
  /** Se corrigió (o borró) un trabajo abierto desde la lista */
  readonly onJobChanged?: (message: string) => void
}

export function FuelTanks({ period, date, refresh, onJobChanged }: FuelTanksProps) {
  const [changes, setChanges] = useState(0)
  const [openKey, setOpenKey] = useState<string | null>(null)
  // El trabajo que se tocó en la lista
  const [openJob, setOpenJob] = useState<JobRef | null>(null)
  // Lo ganado sigue la vista "Con / Sin propina cash"
  const withTips = useTipsView() === 'with'
  const { data, loading } = useFetchData<TanksData>(`/api/fuel/tanks?period=${period}&date=${date}&r=${refresh}-${changes}&${tipsParam(withTips)}`)
  const cycles = data?.cycles ?? []
  // El primero (el tanque actual o el más reciente) se ve abierto
  const keyOf = (cycle: TankCycle) => `${cycle.vehicle?.id ?? ''}:${cycle.from.at}`
  const shown = openKey ?? (cycles[0] ? keyOf(cycles[0]) : null)
  const showVehicle = (data?.tank.vehicles ?? 0) > 1 || new Set(cycles.map(c => c.vehicle?.id ?? null)).size > 1
  // El vehículo en uso aún no tiene llenados (p. ej. uno nuevo): sus trabajos esperan el primero
  const waitingFirstFill = data !== null && data.hasFills && !data.currentHasFills && data.tank.vehicles > 1

  let body: React.ReactNode
  if (!data) {
    body = loading ? <div className="m-3 h-16 animate-pulse rounded-xl bg-ink/[0.05]" /> : null
  } else if (!data.hasFills) {
    body = (
      <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
        <span className={`h-11 w-11 ${FUEL_BADGE}`}><Fuel className="h-5 w-5" /></span>
        <p className="text-[13px] text-ink-2">Cada vez que eches gasolina, anótala: «Llené el tanque», o hasta dónde quedó la aguja. Desde la segunda vez verás cuánto se llevó la gasolina de cada trabajo.</p>
      </div>
    )
  } else if (cycles.length === 0) {
    body = <p className="px-4 py-6 text-center text-[13px] text-ink-2">Ningún tanque se terminó en estas fechas.</p>
  } else {
    body = (
      <div className="divide-y divide-ink/[0.08]">
        {cycles.map(cycle => (
          <TankCard key={keyOf(cycle)} cycle={cycle} showVehicle={showVehicle} open={shown === keyOf(cycle)} onToggle={() => setOpenKey(shown === keyOf(cycle) ? '' : keyOf(cycle))} onOpenJob={setOpenJob} />
        ))}
      </div>
    )
  }

  return (
    <section className={FUEL_CARD}>
      <div className="space-y-3 border-b border-ink/[0.08] p-3">
        <div>
          <div className="flex items-center gap-2 text-[15px] font-bold text-ink">
            <span className={`h-8 w-8 ${FUEL_BADGE}`}><Fuel className="h-4 w-4" /></span> Gasolina por trabajo
          </div>
          <p className="mt-0.5 text-[12px] text-ink-2">Lo que gastaste de un llenado al siguiente se reparte entre los trabajos que hiciste con esa gasolina.</p>
        </div>
        {data && <VehicleRow info={data.tank} onSaved={() => setChanges(c => c + 1)} />}
        {waitingFirstFill && data && (
          <p className="text-[12px] text-ink-2">Anota cada vez que le eches gasolina al {data.tank.vehicle ?? 'vehículo que usas'}: desde la segunda vez verás la gasolina de sus trabajos.</p>
        )}
        {data && <VehicleSources sources={data.sources} onChanged={() => setChanges(c => c + 1)} />}
      </div>
      {body}
      {/* Al corregirlo, la gasolina se vuelve a calcular */}
      {openJob && (
        <JobWindow
          job={openJob}
          onClose={() => setOpenJob(null)}
          onChanged={message => { setChanges(c => c + 1); onJobChanged?.(message) }}
        />
      )}
    </section>
  )
}
