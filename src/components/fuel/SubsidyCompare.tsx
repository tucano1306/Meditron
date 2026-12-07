'use client'

import { formatCurrency } from '@/lib/utils'

// La gasolina sin y con lo que la compañía paga para ella (Fuel Surcharge, TMP
// Fuel), lado a lado, con la resta a la vista. Con ellos ese pago se resta de
// la gasolina y de lo ganado; sin ellos cuenta como ganancia.

/** Nombres de las dos cifras (aquí, en cada tanque y en cada trabajo); los eligió el usuario */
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

function Tile({ label, amount, detail, highlight }: {
  readonly label: string
  readonly amount: string
  readonly detail: React.ReactNode
  readonly highlight?: boolean
}) {
  return (
    <div className={`rounded-lg px-3 py-2 ${highlight ? 'bg-emerald-50 ring-1 ring-emerald-200' : 'bg-[rgba(55,53,47,0.04)]'}`}>
      <div className={`text-[10px] font-semibold uppercase leading-tight tracking-wide ${highlight ? 'text-emerald-800' : 'text-[#787774]'}`}>{label}</div>
      <div className={`text-[16px] font-bold leading-tight tabular-nums ${highlight ? 'text-emerald-900' : 'text-[#37352f]'}`}>{amount}</div>
      <div className="text-[11px] tabular-nums text-[#787774]">{detail}</div>
    </div>
  )
}

function ShareText({ share, of }: { readonly share: number | null; readonly of: string }) {
  if (share === null) return <>sin ganancia</>
  return <><span className={share > 30 ? 'font-semibold text-red-600' : undefined}>{share}%</span> {of}</>
}

export function SubsidyCompare({ cost, net, back, grossEarned, grossShare, share, payer, estimated = false, paid = back }: SubsidyCompareProps) {
  const approx = estimated ? '≈ ' : ''
  const who = payer ? `${payer} te pagó` : 'Te pagaron'
  const extra = Math.round((paid - back) * 100) / 100
  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        <Tile label={WITHOUT_FUEL_PAY} amount={`${approx}${formatCurrency(cost)}`} detail={<ShareText share={grossShare} of={`de ${formatCurrency(grossEarned)}`} />} />
        <Tile label={WITH_FUEL_PAY} amount={`${approx}${formatCurrency(net)}`} detail={<ShareText share={share} of="de lo ganado" />} highlight />
      </div>
      <p className="mt-1.5 text-[11px] leading-snug tabular-nums text-[#787774]">
        {who} <b className="font-semibold text-emerald-700">{formatCurrency(paid)}</b> para gasolina (Fuel Surcharge y TMP Fuel).{' '}
        {extra > 0
          ? `Cubre toda la gasolina y sobran ${formatCurrency(extra)}, que cuentan como ganancia.`
          : `${approx}${formatCurrency(cost)} − ${formatCurrency(back)} = ${approx}${formatCurrency(net)} salió de tu bolsillo.`}
      </p>
    </div>
  )
}
