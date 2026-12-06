'use client'

import { formatCurrency } from '@/lib/utils'

// La gasolina sin y con lo que la compañía paga para ella (Fuel Surcharge, TMP
// Fuel), lado a lado, para comparar. Con ellos ese pago se resta de la
// gasolina y de lo ganado; sin ellos cuenta como ganancia.

/** Nombres de las dos cifras (aquí, en cada tanque y en cada trabajo) */
export const WITHOUT_FUEL_PAY = 'Sin Fuel Surcharge y TMP Fuel'
export const WITH_FUEL_PAY = 'Con Fuel Surcharge y TMP Fuel'

interface SubsidyCompareProps {
  /** Toda la gasolina */
  readonly cost: number
  /** Gasolina menos lo que pagaron para ella */
  readonly net: number
  /** Lo que pagaron para gasolina que se restó (no pasa de la gasolina) */
  readonly back: number
  /** Todo lo ganado (con lo que pagaron para gasolina) */
  readonly grossEarned: number
  /** % de todo lo ganado que se lleva la gasolina entera */
  readonly grossShare: number | null
  /** % de lo ganado sin lo que pagaron para gasolina que se lleva la gasolina real */
  readonly share: number | null
  /** Quién paga para la gasolina; sin nombre: "Te pagaron" */
  readonly payer?: string | null
  readonly estimated?: boolean
  /** Todo lo que pagaron para gasolina, si pasa de la gasolina (lo que sobra es ganancia) */
  readonly paid?: number
}

function Tile({ label, amount, share, of, highlight }: {
  readonly label: string
  readonly amount: string
  readonly share: number | null
  readonly of: number
  readonly highlight?: boolean
}) {
  return (
    <div className={`rounded-lg px-3 py-2 ${highlight ? 'bg-emerald-50 ring-1 ring-emerald-200' : 'bg-[rgba(55,53,47,0.04)]'}`}>
      <div className={`text-[10px] font-semibold uppercase leading-tight tracking-wide ${highlight ? 'text-emerald-800' : 'text-[#787774]'}`}>{label}</div>
      <div className={`text-[16px] font-bold leading-tight tabular-nums ${highlight ? 'text-emerald-900' : 'text-[#37352f]'}`}>{amount}</div>
      <div className={`text-[11px] tabular-nums ${share !== null && share > 30 ? 'text-red-600' : 'text-[#787774]'}`}>
        {share === null ? 'sin ganancia' : `${share}% de ${formatCurrency(of)}`}
      </div>
    </div>
  )
}

export function SubsidyCompare({ cost, net, back, grossEarned, grossShare, share, payer, estimated = false, paid = back }: SubsidyCompareProps) {
  const approx = estimated ? '≈ ' : ''
  const who = payer ? `${payer} te pagó` : 'Te pagaron'
  const coversAll = paid > back
  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        <Tile label={WITHOUT_FUEL_PAY} amount={`${approx}${formatCurrency(cost)}`} share={grossShare} of={grossEarned} />
        <Tile label={WITH_FUEL_PAY} amount={`${approx}${formatCurrency(net)}`} share={share} of={Math.round((grossEarned - back) * 100) / 100} highlight />
      </div>
      <p className="mt-1.5 text-[11px] tabular-nums text-[#787774]">
        {who} {formatCurrency(paid)} de Fuel Surcharge y TMP Fuel. Con ellos, ese pago se resta de la gasolina y de lo ganado.
        {coversAll && ' Cubre toda la gasolina; lo que sobra cuenta como ganancia.'}
      </p>
    </div>
  )
}
