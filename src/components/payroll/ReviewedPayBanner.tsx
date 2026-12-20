'use client'

import { useEffect, useState } from 'react'
import { ClipboardCheck, Loader2, Sparkles } from 'lucide-react'
import type { Company } from '@/lib/companies'
import { missingIn, toAsk, type ReviewedPay, type UnfilledPay } from '@/lib/reviewed-pay'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'
import { sendJson } from '../fare/shared'
import { ReviewedPaySheet } from '../lazy'
import { MoneyBanner, plural } from '../OwedBanner'
import { notify } from '../ui/SaveNotice'
import { SameTipButtons } from './CashTipQuestion'

// Lo que llevas para cobrar de verdad: la suma de los trabajos que ya se
// revisaron con el reporte de la compañía. Al lado de "te debe", que es lo que
// calcula la app y todavía no tiene reporte.

const SKIP_KEY = 'meditron_fill_guide_skipped'

function readSkipped(): string | null {
  try { return localStorage.getItem(SKIP_KEY) } catch { return null }
}

const jobsText = (count: number) => plural(count, 'trabajo', 'trabajos')

/**
 * Trabajos de antes a los que les falta algo de lo acordado: se suma con un
 * toque. La garantía de los ya cobrados va aparte: no es dinero por cobrar.
 */
function FillOffer({ company, unfilled, onFilled }: {
  readonly company: Company
  readonly unfilled: UnfilledPay
  readonly onFilled: () => void
}) {
  const { count, amount, settled, cashTips } = unfilled
  const key = `${company.id}:${count}:${amount}:${settled}`
  const [skipped, setSkipped] = useState<string | null>(readSkipped)
  const [saving, setSaving] = useState(false)
  const [sameTip, setSameTip] = useState<boolean | null>(null)
  if (count + settled === 0 || skipped === key) return null

  const fill = async () => {
    setSaving(true)
    const result = await sendJson<{ count: number; amount: number; settled: number }>(`/api/companies/${company.id}/pay-guide`, 'POST', { sameTip })
    setSaving(false)
    if (!result.ok) { notify(result.error, 'error'); return }
    const { data } = result
    notify([
      data.count > 0 && `Se sumaron ${formatCurrency(data.amount)} en ${jobsText(data.count)}`,
      data.settled > 0 && `Garantía de horas puesta en ${jobsText(data.settled)} ya cobrados`,
    ].filter(Boolean).join('. ') || 'No había nada que sumar')
    onFilled()
  }
  const skip = () => {
    setSkipped(key)
    try { localStorage.setItem(SKIP_KEY, key) } catch { /* solo esta vez */ }
  }

  return (
    <section className="flex items-start gap-3 rounded-xl border border-ink/[0.12] bg-white px-4 py-3 shadow-sm">
      <Sparkles className="mt-0.5 h-5 w-5 flex-shrink-0 text-brand" />
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <div className="text-[14px] font-bold text-ink">{count > 0 ? `Sin sumar: ${formatCurrency(amount)} en ${jobsText(count)}` : `Falta la garantía de horas en ${jobsText(settled)}`}</div>
          {count > 0 && <p className="text-[12px] text-ink-2">La garantía de horas, la propina del vehículo o el driving time de la nota, en lo que todavía no cobras de {company.name}.</p>}
          {settled > 0 && <p className="mt-0.5 text-[12px] text-ink-2">{count > 0 ? `También se pone la garantía de horas en ${jobsText(settled)} que ya cobraste` : 'Ya los cobraste'}: así dicen lo mismo que el reporte y no cambia lo que te deben.</p>}
        </div>
        {cashTips.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[12px] leading-snug text-ink">
            <p>En {cashTips.length === 1 ? 'este trabajo' : `estos ${cashTips.length} trabajos`} la propina en cash es igual a la que paga la compañía: {cashTips.slice(0, 6).map(tip => `${tip.jobNumber ? `#${tip.jobNumber.replace(/^#/, '')}` : formatKeyShort(tip.date)} (${formatCurrency(tip.amount)})`).join(', ')}{cashTips.length > 6 ? ` y ${cashTips.length - 6} más` : ''}. <b>¿Es la misma propina?</b></p>
            <SameTipButtons answer={sameTip} onAnswer={setSameTip} />
            <p className="mt-1.5 text-ink-2">{sameTip === null ? 'Sin contestar, en esos la propina no se suma.' : sameTip ? 'Pasa de cash a Gratuity: no se cuenta dos veces.' : 'Se quedan las dos: la de cash y la de la compañía.'}</p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void fill()} disabled={saving} className="flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-brand-dark disabled:opacity-50 touch-manipulation">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{count + settled === 1 ? 'Sumar al trabajo' : 'Sumar a los trabajos'}
          </button>
          <button type="button" onClick={skip} disabled={saving} className="rounded-lg px-3 py-2 text-[13px] font-semibold text-ink-2 hover:bg-ink/[0.06] touch-manipulation">Ahora no</button>
        </div>
      </div>
    </section>
  )
}

interface ReviewedPayBannerProps {
  readonly company: Company
  readonly refreshTrigger: number
  /** Cambió algún trabajo */
  readonly onChanged: () => void
}

export function ReviewedPayBanner({ company, refreshTrigger, onChanged }: ReviewedPayBannerProps) {
  const [data, setData] = useState<ReviewedPay | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let active = true
    // El aviso es opcional: si falla, se queda lo que había
    void sendJson<ReviewedPay>(`/api/companies/${company.id}/reviewed`, 'GET').then(result => { if (active && result.ok) setData(result.data) })
    return () => { active = false }
  }, [company.id, refreshTrigger])

  if (!data) return null
  const pending = toAsk(data.jobs)

  return (
    <>
      <FillOffer company={company} unfilled={data.unfilled} onFilled={onChanged} />
      {data.jobs.length > 0 && (
        <MoneyBanner
          tone="green"
          color={company.color}
          icon={<ClipboardCheck className="h-5 w-5" />}
          title={<>Llevas <span className="tabular-nums">{formatCurrency(data.total)}</span> para cobrar</>}
          details={[`${plural(data.jobs.length, 'trabajo revisado', 'trabajos revisados')} con el reporte`]}
          warning={pending.length > 0 ? `${plural(pending.length, 'no cumple', 'no cumplen')} lo acordado: faltan ${formatCurrency(missingIn(pending))}` : undefined}
          action="Ver"
          onClick={() => setOpen(true)}
        />
      )}
      {data.jobs.length === 0 && data.justCollected && (
        <button type="button" onClick={() => setOpen(true)} className="w-full py-1 text-center text-[13px] font-semibold text-ink-2 underline underline-offset-2 touch-manipulation">
          Ver los trabajos que ya cobraste
        </button>
      )}
      {open && <ReviewedPaySheet company={company} data={data} onData={setData} onChanged={onChanged} onClose={() => setOpen(false)} />}
    </>
  )
}
