'use client'

import { ChevronRight } from 'lucide-react'
import { formatCurrency, formatDuration } from '@/lib/utils'
import { shownColor, withAlpha } from '@/lib/display'
import { formatTime12 } from '@/lib/report-format'
import { jobTitle, vehicleLabel, type PaymentJob } from '@/lib/payment-jobs'
import { useNow } from '@/hooks/useNow'
import { RepeatBadge } from '@/components/ui/RepeatBadge'
import { JobStatusPill } from './JobStatus'
import { PendingPill } from './shared'

// El trabajo que corre ahora (sin terminar, de las últimas 24 h) en la lista de
// Trabajos, en grande: su estado, el tiempo que lleva corriendo, la hora en que
// empezó, la ruta y lo que te toca. Al tocarlo se abre (ahí se anota la propina
// y se termina). Al comenzar un trabajo de Próximos, la lista lo trae al centro
// de la pantalla. Tarjeta blanca con el borde índigo (estilo «Fintech moderna»,
// .job-live en globals.css).

interface LiveJobCardProps {
  readonly job: PaymentJob
  /** Lo que te toca, con o sin la propina cash (como diga el interruptor) */
  readonly earned: number
  /** El pago de ese día ya estaba anotado (compañías que pagan por día) */
  readonly covered: boolean
  readonly onOpen: (job: PaymentJob) => void
}

export function LiveJobCard({ job, earned, covered, onOpen }: LiveJobCardProps) {
  // El tiempo corre, como un cronómetro
  const now = useNow(1000)
  const elapsed = Math.max(0, Math.floor((now - new Date(job.startTime).getTime()) / 1000))
  const title = jobTitle(job)
  const color = job.company ? shownColor(job.company.color) : null

  return (
    <div data-job-id={job.id} className="py-1">
      <button
        type="button"
        onClick={() => onOpen(job)}
        data-guide="job-open"
        className="job-live group relative block w-full rounded-[28px] px-5 pb-5 pt-4 text-left transition-transform duration-150 touch-manipulation active:scale-[0.99]"
      >
        <div className="flex items-center justify-between gap-2">
          <JobStatusPill closed={false} />
          <span className="truncate text-[12px] font-medium text-ink-2">{`Empezó a las ${formatTime12(job.startTime)}`}</span>
        </div>

        {/* El tiempo que lleva */}
        <div className="mt-4">
          <div className="text-[13px] font-medium text-ink-2">Tiempo del trabajo</div>
          <div className="mt-1 text-[52px] font-bold leading-none tracking-[-0.04em] tabular-nums text-ink">{formatDuration(elapsed)}</div>
        </div>

        {/* Qué trabajo es y lo que te toca */}
        <div className="mt-5 flex items-start gap-3 border-t border-ink/[0.08] pt-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-1.5">
              {color && <span className="mt-[6px] h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />}
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="line-clamp-2 min-w-0 break-words text-[18px] font-bold leading-snug text-ink">{title}</span>
                <RepeatBadge target={{ kind: 'job', id: job.id }} count={job.repeats} tips={job.repeatTips} tipTotal={job.repeatTipTotal} size="md" />
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {job.paymentStatus === 'pending' && <PendingPill small />}
              {job.company && job.company.name !== title && (
                <span className="rounded-md px-2 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: withAlpha(job.company.color, 0.1), color: color ?? undefined }}>{job.company.name}</span>
              )}
              {job.jobNumber && title !== `Trabajo #${job.jobNumber}` && (
                <span className="rounded-md bg-brand px-2 py-0.5 font-mono text-[11px] font-semibold text-white">#{job.jobNumber}</span>
              )}
              {job.vehicle && <span className="rounded-md bg-ink/[0.06] px-2 py-0.5 text-[11px] text-ink-2">{vehicleLabel(job.vehicle)}</span>}
            </div>
          </div>
          {earned > 0 ? (
            <div className="flex-shrink-0 text-right leading-tight">
              <div className="text-[22px] font-extrabold tabular-nums text-emerald-600">{formatCurrency(earned)}</div>
              <div className="text-[11px] font-medium text-ink-2">te toca</div>
            </div>
          ) : covered && (
            <span className="flex-shrink-0 rounded-md bg-ink/[0.06] px-2 py-0.5 text-[11px] font-semibold text-ink-2">Día ya pagado</span>
          )}
        </div>

        {/* La ruta: de dónde (punto hueco) a dónde (punto lleno) */}
        {(job.tripFrom || job.tripTo) && (
          <div className="mt-4 space-y-2.5 text-[14px] font-semibold text-ink">
            {job.tripFrom && (
              <p className="relative flex items-start gap-3">
                <span className="mt-[5px] h-2.5 w-2.5 flex-shrink-0 rounded-full border-2 border-brand bg-white" />
                {job.tripTo && <span aria-hidden className="absolute left-[4px] top-[18px] h-[calc(100%-6px)] w-0.5 bg-brand/25" />}
                <span className="line-clamp-1">{job.tripFrom}</span>
              </p>
            )}
            {job.tripTo && (
              <p className="flex items-start gap-3"><span className="mt-[5px] h-2.5 w-2.5 flex-shrink-0 rounded-full bg-brand" /><span className="line-clamp-1">{job.tripTo}</span></p>
            )}
          </div>
        )}

        {/* Lo que sigue: abrirlo para anotar la propina y terminarlo */}
        <div className="mt-5 flex min-h-[52px] items-center justify-center gap-1.5 rounded-2xl bg-brand px-3 py-2.5 text-[15px] font-bold text-white shadow-[0_10px_20px_-12px_rgb(91_61_245/0.8)] transition-colors group-hover:bg-brand-dark">
          <span className="min-w-0 text-center leading-snug">Toca para terminarlo o anotar la propina</span>
          <ChevronRight className="h-4 w-4 flex-shrink-0" />
        </div>
      </button>
    </div>
  )
}
