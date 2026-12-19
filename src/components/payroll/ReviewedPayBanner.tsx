'use client'

import { useEffect, useState } from 'react'
import { ClipboardCheck, Loader2, Sparkles } from 'lucide-react'
import type { Company } from '@/lib/companies'
import { missingIn, toAsk, type ReviewedPay } from '@/lib/reviewed-pay'
import { formatCurrency } from '@/lib/utils'
import { sendJson } from '../fare/shared'
import { ReviewedPaySheet } from '../lazy'
import { MoneyBanner, plural } from '../OwedBanner'
import { notify } from '../ui/SaveNotice'

// Lo que llevas para cobrar de verdad: la suma de los trabajos que ya se
// revisaron con el reporte de la compañía. Al lado de "te debe", que es lo que
// calcula la app y todavía no tiene reporte.

const SKIP_KEY = 'meditron_fill_guide_skipped'

function readSkipped(): string | null {
  try { return localStorage.getItem(SKIP_KEY) } catch { return null }
}

/** Trabajos por cobrar de antes, sin la propina o el driving time acordados: se suman con un toque */
function FillOffer({ company, count, amount, onFilled }: {
  readonly company: Company
  readonly count: number
  readonly amount: number
  readonly onFilled: () => void
}) {
  const key = `${company.id}:${count}:${amount}`
  const [skipped, setSkipped] = useState<string | null>(readSkipped)
  const [saving, setSaving] = useState(false)
  if (count === 0 || skipped === key) return null

  const fill = async () => {
    setSaving(true)
    const result = await sendJson<{ count: number; amount: number }>(`/api/companies/${company.id}/pay-guide`, 'POST')
    setSaving(false)
    if (!result.ok) { notify(result.error, 'error'); return }
    notify(`Se sumaron ${formatCurrency(result.data.amount)} en ${plural(result.data.count, 'trabajo', 'trabajos')}`)
    onFilled()
  }
  const skip = () => {
    setSkipped(key)
    try { localStorage.setItem(SKIP_KEY, key) } catch { /* solo esta vez */ }
  }

  return (
    <section className="flex items-start gap-3 rounded-xl border border-ink/[0.12] bg-white px-4 py-3 shadow-sm">
      <Sparkles className="mt-0.5 h-5 w-5 flex-shrink-0 text-brand" />
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-bold text-ink">Sin sumar: {formatCurrency(amount)} en {plural(count, 'trabajo', 'trabajos')}</div>
        <p className="text-[12px] text-ink-2">La propina del vehículo o el driving time de la nota, en lo que todavía no cobras de {company.name}.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={() => void fill()} disabled={saving} className="flex items-center gap-1.5 rounded-lg bg-brand px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-brand-dark disabled:opacity-50 touch-manipulation">
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{count === 1 ? 'Sumar al trabajo' : 'Sumar a los trabajos'}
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
      <FillOffer company={company} count={data.unfilled.count} amount={data.unfilled.amount} onFilled={onChanged} />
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
