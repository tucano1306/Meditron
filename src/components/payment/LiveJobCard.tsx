'use client'

import { ChevronRight } from 'lucide-react'
import { formatCurrency, formatDuration } from '@/lib/utils'
import { shownColor, withAlpha } from '@/lib/display'
import { formatTime12 } from '@/lib/report-format'
import { jobTitle, vehicleLabel, type PaymentJob } from '@/lib/payment-jobs'
import { useNow } from '@/hooks/useNow'
import { JobStatusPill } from './JobStatus'
import { PendingPill } from './shared'

// El trabajo que corre ahora (sin terminar, de las últimas 24 h) en la lista de
// Trabajos, en grande: su estado, el tiempo que lleva corriendo, la hora en que
// empezó, la ruta y lo que te toca. Al tocarlo se abre (ahí se anota la propina
// y se termina). Al comenzar un trabajo de Próximos, la lista lo trae al centro
// de la pantalla.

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
    // Más ancha que las demás y con un resplandor verde detrás que respira
    <div data-job-id={job.id} className="relative isolate -mx-1.5 py-1.5">
      <span aria-hidden className="job-live-glow" />
      <button
        type="button"
        onClick={() => onOpen(job)}
        data-guide="job-open"
        className="job-live group relative block w-full rounded-3xl px-4 pb-4 pt-3.5 text-left transition-transform duration-150 touch-manipulation active:scale-[0.99]"
      >
        <div className="flex items-center justify-between gap-2">
          <JobStatusPill closed={false} />
          <span className="truncate text-[12px] font-medium text-ink-2">{`Empezó a las ${formatTime12(job.startTime)}`}</span>
        </div>

        {/* El tiempo que lleva */}
        <div className="mt-3 text-center">
          <div className="font-mono text-[44px] font-bold leading-none tracking-tight tabular-nums text-ink">{formatDuration(elapsed)}</div>
          <div className="mt-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-emerald-700">Tiempo del trabajo</div>
        </div>

        {/* Qué trabajo es y lo que te toca */}
        <div className="mt-4 flex items-start gap-3 border-t border-emerald-200/80 pt-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-1.5">
              {color && <span className="mt-[6px] h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />}
              <span className="line-clamp-2 min-w-0 break-words text-[18px] font-bold leading-snug text-ink">{title}</span>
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

        {/* La ruta */}
        {(job.tripFrom || job.tripTo) && (
          <div className="mt-3 space-y-1 rounded-xl bg-white/80 px-3 py-2 text-[13px] text-ink ring-1 ring-emerald-100">
            {job.tripFrom && (
              <p className="flex items-start gap-2"><span className="mt-[5px] h-2 w-2 flex-shrink-0 rounded-full bg-emerald-500" /><span className="line-clamp-1">{job.tripFrom}</span></p>
            )}
            {job.tripTo && (
              <p className="flex items-start gap-2"><span className="mt-[5px] h-2 w-2 flex-shrink-0 rounded-full bg-rose-500" /><span className="line-clamp-1">{job.tripTo}</span></p>
            )}
          </div>
        )}

        {/* Lo que sigue: abrirlo para anotar la propina y terminarlo */}
        <div className="mt-3 flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2.5 text-[14px] font-bold text-white shadow-sm transition-colors group-hover:bg-emerald-700">
          <span className="min-w-0 text-center leading-snug">Toca para terminarlo o anotar la propina</span>
          <ChevronRight className="h-4 w-4 flex-shrink-0" />
        </div>
      </button>
    </div>
  )
}
