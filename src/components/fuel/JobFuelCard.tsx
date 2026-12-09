'use client'

import { Fuel } from 'lucide-react'
import { gallonsLabel, tipsParam } from '@/lib/fuel'
import { basisLabel, type JobFuel, type JobFuelResult, type TankFill } from '@/lib/fuel-tanks'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { useTipsView } from '@/hooks/useTipsView'
import { useFetchData } from '../payment/data'
import { FUEL_BADGE, FUEL_ICON } from './theme'

// Lo que le queda al chofer de un trabajo después de la gasolina (de tanque
// lleno a tanque lleno; ver la pestaña Gasolina), con lo que la compañía paga
// para la gasolina (Fuel Surcharge, TMP Fuel). Solo para quien maneja.

const day = (fill: TankFill) => formatKeyShort(fill.date)

/**
 * La gasolina de un trabajo terminado. `version` cambia cuando cambia el pago
 * del trabajo (p. ej. la tarifa), para volver a pedirla.
 */
export function useJobFuel(kind: 'payment' | 'hourly', jobId: string, version = ''): JobFuelResult | null {
  const profile = useProfile()
  // Lo ganado sigue la vista "Con / Sin propina cash"
  const withTips = useTipsView() === 'with'
  const drives = !profile || offersDrivingTools(profile.workType)
  const url = drives
    ? `/api/fuel/tanks?kind=${kind}&job=${encodeURIComponent(jobId)}&${tipsParam(withTips)}${version ? `&v=${encodeURIComponent(version)}` : ''}`
    : null
  return useFetchData<JobFuelResult>(url).data
}

/** `version` cambia cuando cambia el pago o la propina del trabajo, para volver a pedirla */
export function JobFuelCard({ kind, jobId, version }: { readonly kind: 'payment' | 'hourly'; readonly jobId: string; readonly version?: string }) {
  return <JobFuelView data={useJobFuel(kind, jobId, version)} />
}

/** De dónde sale la gasolina del trabajo (qué tanque y cómo se repartió) */
function fuelDetail(fuel: JobFuel, data: Extract<JobFuelResult, { usesVehicle: true }>): string {
  const { cycle, jobs } = data
  if (fuel.estimated && cycle && cycle.to === null && cycle.endedAt !== null) return `Estimado con lo que gastó el tanque anterior${cycle.vehicle?.name ? ` del ${cycle.vehicle.name}` : ''}: no se volvió a llenar antes de cambiar de vehículo.`
  if (fuel.estimated && cycle && cycle.to === null) return 'Estimado con lo que gastó el tanque anterior; se calcula cuando llenes el tanque o marques la aguja.'
  if (fuel.estimated) return 'Estimado: es de antes del primer llenado que anotaste.'
  return `Tanque del ${day(cycle!.from)} al ${day(cycle!.to!)}: ${fuel.gauge ? '≈ ' : ''}${formatCurrency(cycle!.cost)} entre ${jobs} ${jobs === 1 ? 'trabajo' : 'trabajos'}, ${basisLabel(fuel.basis)}.${fuel.gauge ? ' Medido con la aguja: es aproximado.' : ''}`
}

const cents = (n: number) => Math.round(n * 100) / 100

/** Una fila del desglose: lo que es a la izquierda y el monto a la derecha */
function Row({ label, amount, strong = false, tone = 'text-ink' }: {
  readonly label: string
  readonly amount: string
  readonly strong?: boolean
  readonly tone?: string
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13px] tabular-nums">
      <span className={`min-w-0 truncate text-ink ${strong ? 'font-semibold' : ''}`}>{label}</span>
      <span className={`flex-shrink-0 ${strong ? 'font-bold' : 'font-medium'} ${tone}`}>{amount}</span>
    </div>
  )
}

/** Un color de la barra con lo que es y cuánto */
function Legend({ dot, label, amount }: { readonly dot: string; readonly label: string; readonly amount: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="inline-flex min-w-0 items-center gap-1.5 text-ink-2">
        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${dot}`} />
        <span className="truncate">{label}</span>
      </span>
      <span className="flex-shrink-0 font-medium text-ink">{amount}</span>
    </div>
  )
}

/**
 * Quién pagó la gasolina del viaje: el Fuel Surcharge que viene dentro del
 * pago y, si no alcanzó, la ganancia del chofer (un gasto, no una pérdida).
 * Si sobró, lo que sobró se queda con él.
 */
function FuelPaidBy({ cost, covered, fuelPay, pay, approx }: {
  readonly cost: number
  /** Lo que cubrió el Fuel Surcharge de la gasolina */
  readonly covered: number
  /** El Fuel Surcharge que viene en el pago */
  readonly fuelPay: number
  readonly pay: number
  readonly approx: string
}) {
  const mine = cents(cost - covered)
  const surplus = cents(fuelPay - covered)
  const share = cost > 0 ? Math.min(100, (covered / cost) * 100) : 100
  return (
    <div className="mt-3 rounded-xl bg-ink/[0.03] px-3 py-2.5 text-[12px] tabular-nums">
      <div className="flex items-baseline justify-between gap-3 font-semibold text-ink">
        <span>¿Quién pagó la gasolina?</span>
        <span>{approx}{formatCurrency(cost)}</span>
      </div>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-ink/[0.15]" aria-hidden>
        <div className="h-full rounded-full bg-brand" style={{ width: `${share}%` }} />
      </div>
      <div className="mt-2 space-y-1">
        <Legend dot="bg-brand" label="El Fuel Surcharge de tu pago" amount={formatCurrency(covered)} />
        {mine > 0 && <Legend dot="bg-ink/[0.3]" label="Salió de tu ganancia" amount={`${approx}${formatCurrency(mine)}`} />}
      </div>
      {surplus > 0 && <p className="mt-1.5 font-medium text-emerald-700">Te sobraron {formatCurrency(surplus)} del Fuel Surcharge: son tuyos.</p>}
      {pay > 0 && (
        <p className="mt-1.5 text-[11px] leading-snug text-ink-3">
          El Fuel Surcharge ({formatCurrency(fuelPay)}) ya viene dentro del pago de {formatCurrency(pay)}: no es dinero aparte.
        </p>
      )}
    </div>
  )
}

/**
 * El trabajo con su gasolina, como una cuenta: el pago (+ la propina cash)
 * − la gasolina del viaje = lo que te queda. Abajo, quién pagó esa gasolina:
 * el Fuel Surcharge (TMP Fuel) que ya viene dentro del pago y, si no alcanzó,
 * la ganancia del chofer. `showLeft` en false (el pago del día va en otro
 * registro) muestra solo la gasolina.
 */
export function JobFuelView({ data, showLeft = true }: { readonly data: JobFuelResult | null; readonly showLeft?: boolean }) {
  if (!data?.usesVehicle) return null

  const { fuel, cycle } = data
  if (!fuel) {
    return (
      <div className="flex items-start gap-2.5 rounded-2xl border border-ink/[0.06] bg-white px-4 py-3 text-[12px] text-ink-2 shadow-sm">
        <Fuel className={`mt-0.5 h-4 w-4 flex-shrink-0 ${FUEL_ICON}`} />
        <span>
          {cycle
            ? 'La gasolina de este trabajo se calcula cuando llenes el tanque o marques la aguja al echar.'
            : 'Anota en Gasolina cada vez que eches gasolina y aquí verás cuánto se llevó la gasolina de este trabajo.'}
        </span>
      </div>
    )
  }

  const approx = fuel.estimated || fuel.gauge ? '≈ ' : ''
  const payer = fuel.job.companyName ?? 'la compañía'
  const tip = fuel.job.tip
  const pay = cents(fuel.job.earned - tip)
  // Lo que viene para gasolina dentro del pago
  const fuelPay = fuel.job.fuelBack
  const left = cents(pay - fuel.cost + tip)

  return (
    <div className="rounded-2xl border border-ink/[0.06] bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink">
          <span className={`h-8 w-8 ${FUEL_BADGE}`}><Fuel className="h-4 w-4" /></span>
          {showLeft ? 'Lo que te queda' : 'Gasolina'}
          {fuel.estimated && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">ESTIMADO</span>}
        </span>
        {fuel.gallons !== null && <span className="text-[12px] tabular-nums text-ink-2">{gallonsLabel(fuel.gallons)}</span>}
      </div>

      {/* La cuenta: pago (+ propina cash) − gasolina = lo que te queda */}
      <div className="space-y-1.5">
        {showLeft && <Row label={`Pago de ${payer}`} amount={formatCurrency(pay)} strong />}
        {showLeft && tip > 0 && <Row label="Propina cash" amount={`+${formatCurrency(tip)}`} tone="text-emerald-600" />}
        <Row label="Gasolina de este viaje" amount={`${approx}${showLeft ? '−' : ''}${formatCurrency(fuel.cost)}`} strong={!showLeft} />
      </div>

      {showLeft && (
        <div className={`mt-2.5 flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 ${left < 0 ? 'bg-red-50' : 'bg-emerald-50'}`}>
          <span className="text-[13px] font-semibold text-ink">Te queda después de gasolina</span>
          <span className={`flex-shrink-0 text-[20px] font-extrabold tabular-nums ${left < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{approx}{formatCurrency(left)}</span>
        </div>
      )}

      {fuelPay > 0 && <FuelPaidBy cost={fuel.cost} covered={fuel.fuelBack} fuelPay={fuelPay} pay={pay} approx={approx} />}
      <p className="mt-2 text-[11px] text-ink-3">{fuelDetail(fuel, data)}</p>
    </div>
  )
}
