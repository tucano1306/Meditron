import { formatKeyShort } from '@/lib/report-format'
import type { ReviewTicketInfo } from '@/lib/reviewed-pay'
import { formatCurrency } from '@/lib/utils'
import { sentLabel } from '../SendJobsEmail'

// La cuenta de los correos enviados para pedir que revisen un pago: su número,
// cuándo salió, qué trabajos llevaba y si la compañía ya los corrigió.

interface ReviewTicketsProps {
  readonly tickets: readonly ReviewTicketInfo[]
  readonly onOpenJob: (jobId: string) => void
}

export function ReviewTickets({ tickets, onOpenJob }: ReviewTicketsProps) {
  if (tickets.length === 0) return null
  const pending = tickets.filter(ticket => ticket.pending).length
  return (
    <section>
      <h3 className="text-[15px] font-bold text-ink">
        Tickets enviados <span className="font-semibold text-ink-3">{tickets.length}</span>
      </h3>
      <p className="text-[12px] text-ink-2">{pending === 0 ? 'Todos resueltos' : pending === 1 ? '1 pendiente de que lo corrijan' : `${pending} pendientes de que los corrijan`}</p>
      <ul className="mt-2 divide-y divide-ink/[0.07] rounded-2xl border border-ink/[0.12] px-3.5">
        {tickets.map(ticket => (
          <li key={ticket.number} className="py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[15px] font-bold tabular-nums text-ink">Ticket #{ticket.number}</span>
              <span className="text-[15px] font-bold tabular-nums text-ink">{formatCurrency(ticket.missing)}</span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between gap-3 text-[12px] text-ink-2">
              <span>Enviado {sentLabel(ticket.sentAt)}</span>
              <span className={`flex-shrink-0 font-semibold ${ticket.pending ? 'text-amber-800' : 'text-emerald-700'}`}>{ticket.pending ? 'Pendiente' : 'Resuelto'}</span>
            </div>
            {ticket.jobs.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {ticket.jobs.map(job => (
                  <button key={job.id} type="button" onClick={() => onOpenJob(job.id)} className="rounded-lg bg-ink/[0.05] px-2.5 text-[13px] font-semibold tabular-nums text-ink hover:bg-ink/[0.09] touch-manipulation">
                    {job.jobNumber ? `#${job.jobNumber}` : formatKeyShort(job.date)}
                  </button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
