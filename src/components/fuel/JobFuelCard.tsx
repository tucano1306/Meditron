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
import { PAY_ACCENT } from '../payment/shared'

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
function Row({ label, amount, sub = false, strong = false, tone = 'text-ink' }: {
  readonly label: string
  readonly amount: string
  /** Detalle de la fila de arriba (con sangría, más chico) */
  readonly sub?: boolean
  readonly strong?: boolean
  readonly tone?: string
}) {
  return (
    <div className={`flex items-baseline justify-between gap-3 tabular-nums ${sub ? 'pl-3 text-[12px]' : 'text-[13px]'}`}>
      <span className={`min-w-0 truncate ${sub ? 'text-ink-2' : strong ? 'font-semibold text-ink' : 'text-ink'}`}>{sub ? `· ${label}` : label}</span>
      <span className={`flex-shrink-0 ${strong ? 'font-bold' : 'font-medium'} ${tone}`}>{amount}</span>
    </div>
  )
}

/**
 * El trabajo con su gasolina: el pago, lo que viene para gasolina dentro de él
 * (Fuel Surcharge, TMP Fuel), la gasolina que se llevó, cuánto puso el chofer y
 * lo que le queda. Lo que queda es el pago menos toda la gasolina (lo de
 * gasolina ya viene en el pago), o sea su ganancia menos lo que puso él.
 * `showLeft` en false (el pago del día va en otro registro) muestra solo la gasolina.
 */
export function JobFuelView({ data, showLeft = true }: { readonly data: JobFuelResult | null; readonly showLeft?: boolean }) {
  if (!data?.usesVehicle) return null

  const { fuel, cycle } = data
  if (!fuel) {
    return (
      <div className="flex items-start gap-2.5 rounded-2xl border border-ink/[0.06] bg-white px-4 py-3 text-[12px] text-ink-2 shadow-sm">
        <Fuel className="mt-0.5 h-4 w-4 flex-shrink-0" style={{ color: PAY_ACCENT }} />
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
  // Lo que viene para gasolina dentro del pago, lo que cubrió de la gasolina y lo que sobró
  const fuelPay = fuel.job.fuelBack
  const covered = fuel.fuelBack
  const surplus = cents(fuelPay - covered)
  const left = cents(pay - fuel.cost + tip)

  return (
    <div className="rounded-2xl border border-ink/[0.06] bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-100"><Fuel className="h-4 w-4 text-orange-600" /></span>
          {showLeft ? 'Lo que te queda' : 'Gasolina'}
          {fuel.estimated && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">ESTIMADO</span>}
        </span>
        {fuel.gallons !== null && <span className="text-[12px] tabular-nums text-ink-2">{gallonsLabel(fuel.gallons)}</span>}
      </div>

      <div className="space-y-1.5">
        {showLeft && (
          <>
            <Row label={`Pago de ${payer}`} amount={formatCurrency(pay)} strong />
            {fuelPay > 0 && (
              <>
                <Row label="Para gasolina (Fuel Surcharge)" amount={`−${formatCurrency(fuelPay)}`} sub />
                <Row label="Tu ganancia" amount={formatCurrency(cents(pay - fuelPay))} strong />
              </>
            )}
            <div className="!my-2.5 border-t border-dashed border-ink/[0.1]" />
          </>
        )}

        {fuelPay > 0 ? (
          <>
            <Row label="Gasolina del viaje" amount={`${approx}${formatCurrency(fuel.cost)}`} />
            <Row label={`La cubre ${payer}`} amount={formatCurrency(covered)} sub />
            <Row label="De tu bolsillo" amount={fuel.net > 0 ? `${approx}−${formatCurrency(fuel.net)}` : formatCurrency(0)} sub tone={fuel.net > 0 ? 'text-red-600' : 'text-ink'} />
            {surplus > 0 && <Row label="Te sobra del Fuel Surcharge" amount={`+${formatCurrency(surplus)}`} sub tone="text-emerald-600" />}
          </>
        ) : (
          <Row label="Gasolina del viaje" amount={`${approx}−${formatCurrency(fuel.cost)}`} tone="text-red-600" />
        )}

        {showLeft && tip > 0 && <Row label="Propina cash" amount={`+${formatCurrency(tip)}`} tone="text-emerald-600" />}
      </div>

      {showLeft && (
        <div className={`mt-3 flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 ${left < 0 ? 'bg-red-50' : 'bg-emerald-50'}`}>
          <span className="text-[13px] font-semibold text-ink">Te queda después de gasolina</span>
          <span className={`flex-shrink-0 text-[20px] font-extrabold tabular-nums ${left < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{approx}{formatCurrency(left)}</span>
        </div>
      )}
      <p className="mt-2 text-[11px] text-ink-3">{fuelDetail(fuel, data)}</p>
    </div>
  )
}
