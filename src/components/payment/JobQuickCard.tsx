'use client'

import { useState } from 'react'
import { Loader2, Lock, RotateCcw, Square } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'
import { formatKeyLong, formatTime12 } from '@/lib/report-format'
import { JOB_EXTRAS, type JobExtraKey, type PaymentJob } from '@/lib/payment-jobs'
import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { useNow } from '@/hooks/useNow'
import { QuickMoneyTile, useQuickSave } from '../QuickMoneyTile'
import { floridaDateKey } from './data'
import { JobStatusPill } from './JobStatus'

// Lo que el chofer anota al terminar el viaje: la propina en cash, tolls,
// parking y misceláneos. Se tocan, se escriben y se guardan solos. Con
// "Cerrar trabajo" queda terminado (y se puede reabrir); si el trabajo sigue,
// "Terminar trabajo" además pone la salida con la hora del teléfono.

type QuickKey = 'tip' | JobExtraKey

const MINUTE_MS = 60_000
const DAY_MS = 24 * 3600_000

/** Guarda solo los campos que vienen de un trabajo; devuelve cómo quedó */
export async function patchJob(id: string, body: Record<string, unknown>): Promise<PaymentJob> {
  const res = await fetch(`/api/payment/jobs/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success) throw new Error(json?.error || 'No se pudo guardar')
  return json.data as PaymentJob
}

interface JobQuickCardProps {
  readonly job: PaymentJob
  readonly tipLabel: string
  /** Tolls, parking y misceláneos del trabajo (en las de % del viaje vienen de la tarifa) */
  readonly extras: Readonly<Record<JobExtraKey, number>>
  /** Se guardó algo: el trabajo como quedó y el aviso para la lista */
  readonly onSaved: (job: PaymentJob, message: string) => void
}

export function JobQuickCard({ job, tipLabel, extras, onSaved }: JobQuickCardProps) {
  const profile = useProfile()
  const drives = !profile || offersDrivingTools(profile.workType)
  const closed = job.closedAt !== null
  const [closing, setClosing] = useState(false)

  const labels = { tip: tipLabel, ...Object.fromEntries(JOB_EXTRAS.map(e => [e.key, e.label])) } as Record<QuickKey, string>

  const quick = useQuickSave<QuickKey, PaymentJob>({
    server: { tip: job.tip, ...extras },
    send: (key, value) => patchJob(job.id, { [key]: value }),
    onSaved: (updated, key, value) => onSaved(updated, value > 0 ? `${labels[key]}: ${formatCurrency(value)} guardado` : `${labels[key]} quitado`),
    cheerKey: 'tip',
  })

  // El trabajo sigue (la salida la propuso la app): «Terminar trabajo» la pone con la hora del teléfono
  const now = useNow(10_000)
  const sinceStart = now - new Date(job.startTime).getTime()
  const finishable = !closed && job.endPending && sinceStart >= MINUTE_MS && sinceStart <= DAY_MS

  const finishNow = () => {
    const at = new Date().toISOString()
    setClosing(true)
    quick.setError(null)
    // Después de lo que esté guardándose
    quick.enqueue(async () => {
      try {
        const updated = await patchJob(job.id, { finishAt: at, closed: true })
        onSaved(updated, `Trabajo terminado a las ${formatTime12(updated.endTime)}`)
      } catch (err) {
        quick.setError(err instanceof Error ? err.message : 'Error de conexión')
      } finally {
        setClosing(false)
      }
    })
  }

  const setClosed = (next: boolean) => {
    setClosing(true)
    quick.setError(null)
    // Después de lo que esté guardándose
    quick.enqueue(async () => {
      try {
        const updated = await patchJob(job.id, { closed: next })
        onSaved(updated, next ? 'Trabajo cerrado' : 'Trabajo reabierto')
      } catch (err) {
        quick.setError(err instanceof Error ? err.message : 'Error de conexión')
      } finally {
        setClosing(false)
      }
    })
  }

  const tiles = [
    { key: 'tip' as QuickKey, label: tipLabel },
    // Tolls y parking son de choferes; si ya tiene algo, se ve igual
    ...JOB_EXTRAS.filter(e => drives || extras[e.key] > 0),
  ].filter(tile => !closed || quick.valueOf(tile.key) > 0) // Cerrado: solo lo que se anotó

  return (
    <div className={`rounded-xl border p-4 ${closed ? 'border-[rgba(55,53,47,0.14)] bg-[rgba(55,53,47,0.03)]' : 'border-emerald-200 bg-emerald-50/40'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <JobStatusPill closed={closed} />
        {closed && job.closedAt && (
          <span className="text-[12px] text-[#787774]">
            Cerrado el {formatKeyLong(floridaDateKey(job.closedAt)).toLowerCase()} · {formatTime12(job.closedAt)}
          </span>
        )}
      </div>
      <p className="mt-2 text-[12px] text-[#787774]">
        {!closed ? 'Toca para anotar; se guarda solo.' : tiles.length > 0 ? 'Lo anotado en el viaje:' : 'Sin propina ni gastos del viaje anotados.'}
      </p>

      {tiles.length > 0 && (
        <div className={`mt-2 grid gap-2 ${tiles.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
          {tiles.map(tile => (
            <QuickMoneyTile
              key={tile.key}
              label={tile.label}
              value={quick.valueOf(tile.key)}
              state={quick.stateOf(tile.key)}
              readOnly={closed}
              cheer={tile.key === 'tip'}
              burst={quick.burstOf(tile.key)}
              onCommit={value => quick.save(tile.key, value)}
            />
          ))}
        </div>
      )}

      {quick.error && <p className="mt-2 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] text-[#dc2626]">{quick.error}</p>}

      {closed ? (
        <button
          type="button"
          onClick={() => setClosed(false)}
          disabled={closing}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-[13px] font-semibold text-[#787774] hover:bg-[rgba(55,53,47,0.06)] hover:text-[#37352f] disabled:opacity-60 touch-manipulation"
        >
          {closing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
          Reabrir
        </button>
      ) : finishable ? (
        <div className="mt-3 space-y-1.5">
          <button
            type="button"
            onClick={finishNow}
            disabled={closing}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#191919] py-3 text-[14px] font-semibold text-white transition-colors hover:bg-black disabled:opacity-60 touch-manipulation"
          >
            {closing || quick.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Square className="h-4 w-4" />}
            Terminar trabajo · {formatTime12(new Date(now))}
          </button>
          <p className="text-center text-[11px] text-[#787774]">Se guarda la hora del teléfono como salida. ¿Terminó antes? Cambia la hora en Horario.</p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setClosed(true)}
          disabled={closing}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#191919] py-3 text-[14px] font-semibold text-white transition-colors hover:bg-black disabled:opacity-60 touch-manipulation"
        >
          {closing || quick.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
          Cerrar trabajo
        </button>
      )}
    </div>
  )
}
