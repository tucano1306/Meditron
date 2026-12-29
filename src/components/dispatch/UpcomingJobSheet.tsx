'use client'

import type { ReactNode } from 'react'
import { AlarmClock, AlertTriangle, Ban, Bus, Car, Clock, MapPin, MessageSquare, Plane, Play, StickyNote, Users, Wallet, X } from 'lucide-react'
import { BottomSheet } from '@/components/ui/BottomSheet'
import type { UpcomingJobView } from '@/lib/dispatch-store'
import { formatCurrency } from '@/lib/utils'
import { dayLabel, time12, untilLabel } from './format'
import { RepeatClientLine } from '@/components/history/RepeatClientLine'
import { PassengerRatingBlock } from '@/components/PassengerRating'

interface UpcomingJobSheetProps {
  readonly job: UpcomingJobView
  readonly now: number
  readonly busy: boolean
  readonly error: string | null
  /** false: llegó sin compañía; primero se dice de cuál es */
  readonly canStart: boolean
  /** «Comenzar solos a su hora»: "Empieza solo a las 2:21 PM" (null: apagado o no empieza solo) */
  readonly autoLine?: string | null
  readonly onStart: () => void
  readonly onDismiss: () => void
  readonly onClose: () => void
}

function Row({ icon, label, children }: { readonly icon: ReactNode; readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2.5">
      <span className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-600 [&_svg]:h-4 [&_svg]:w-4">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-3">{label}</p>
        <div className="text-[14px] text-ink">{children}</div>
      </div>
    </div>
  )
}

// Todo lo que trae el correo del trabajo, para leerlo antes de comenzar
export function UpcomingJobSheet({ job, now, busy, error, canStart, autoLine = null, onStart, onDismiss, onClose }: UpcomingJobSheetProps) {
  const cancelled = job.cancelledAt !== null
  const when = [dayLabel(job.date, now), time12(job.time)].filter(Boolean).join(' · ')
  const until = untilLabel(job.pickupAt, now)
  return (
    <BottomSheet
      title={`Trabajo #${job.jobNumber}`}
      subtitle={[job.sourceName, job.serviceType].filter(Boolean).join(' · ')}
      onClose={onClose}
      locked={busy}
      footer={(
        <>
          <button
            type="button"
            onClick={onDismiss}
            disabled={busy}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-ink/[0.12] bg-white px-3 py-3 text-[14px] font-semibold text-ink-2 disabled:opacity-50 touch-manipulation"
          >
            <X className="h-4 w-4" /> {cancelled ? 'Quitar' : 'Descartar'}
          </button>
          {!cancelled && canStart && (
            <button
              type="button"
              onClick={onStart}
              disabled={busy}
              className="flex flex-[2] items-center justify-center gap-2 rounded-xl bg-brand-gradient px-3 py-3 text-[15px] font-bold text-white shadow-hero disabled:opacity-60 touch-manipulation"
            >
              <Play className="h-4 w-4 fill-current" /> {busy ? 'Comenzando…' : 'Comenzar'}
            </button>
          )}
        </>
      )}
    >
      <div className="space-y-3 px-5 py-4">
        {cancelled && (
          <p className="flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2.5 text-[13px] font-semibold text-rose-700">
            <Ban className="h-4 w-4 flex-shrink-0" /> Este trabajo fue cancelado
          </p>
        )}
        {!cancelled && job.modifiedAt && (
          <p className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] font-semibold text-amber-800">
            <AlertTriangle className="h-4 w-4 flex-shrink-0" /> Cambió: revisa la hora y la ruta
          </p>
        )}
        {error && <p className="rounded-xl bg-rose-50 px-3 py-2.5 text-[13px] text-rose-700">{error}</p>}

        <div className="divide-y divide-ink/[0.07]">
          <Row icon={<Clock />} label="Recogida">
            <span className="font-semibold">{when || 'Sin hora'}</span>
            {until && <span className="ml-1.5 text-ink-2">({until})</span>}
          </Row>
          {(job.vehicle || job.unit || job.car) && (
            <Row icon={job.vehicleClass === 'bus' ? <Bus /> : <Car />} label="Vehículo">
              {[job.vehicle, job.car].filter(Boolean).join(' · ')}
              {job.unit && <span className="ml-1.5 rounded-md bg-ink/[0.06] px-1.5 py-0.5 font-mono text-[12px]">{job.unit}</span>}
            </Row>
          )}
          {(job.pax || job.passenger) && (
            <Row icon={<Users />} label="Pasajeros">
              {[job.pax ? `${job.pax} pax` : null, job.passenger].filter(Boolean).join(' · ')}
              <RepeatClientLine target={{ kind: 'upcoming', id: job.id }} trips={job.clientTrips} tips={job.clientTips} tipTotal={job.clientTipTotal} className="mt-1.5" />
              {/* Lo que le dieron los choferes de Larry's, con su nombre y la fecha */}
              <PassengerRatingBlock view={job.passengerRating} className="mt-2" />
            </Row>
          )}
          {(job.pickup || job.dropoff || job.stops.length > 0) && (
            <Row icon={<MapPin />} label="Ruta">
              <ol className="space-y-1.5">
                {job.pickup && <li><span className="mr-1.5 font-bold text-emerald-600">PU</span>{job.pickup}</li>}
                {/* Como en la hoja del viaje: ST es una parada extra y WT una espera */}
                {job.stops.map((stop, i) => (
                  <li key={`${i}:${stop.place}`} data-sheet-stop={stop.kind}>
                    <span className={`mr-1.5 font-bold ${stop.kind === 'wait' ? 'text-ink-3' : 'text-amber-600'}`}>{stop.kind === 'wait' ? 'WT' : 'ST'}</span>{stop.place}
                  </li>
                ))}
                {job.dropoff && <li><span className="mr-1.5 font-bold text-rose-600">DO</span>{job.dropoff}</li>}
              </ol>
            </Row>
          )}
          {job.flight && <Row icon={<Plane />} label="Vuelo">{job.flight}</Row>}
          {job.notes && <Row icon={<StickyNote />} label="Notas"><p className="whitespace-pre-line">{job.notes}</p></Row>}
          {job.message && <Row icon={<MessageSquare />} label="Mensaje"><p className="whitespace-pre-line">{job.message}</p></Row>}
          {(job.baseRate || job.totalRate || job.payment || job.estimate) && (
            <Row icon={<Wallet />} label="Pago">
              <div className="space-y-0.5">
                {job.baseRate ? <p>Flat Rate <span className="font-semibold">{formatCurrency(job.baseRate)}</span>{job.totalRate ? <span className="text-ink-2"> · total {formatCurrency(job.totalRate)}</span> : null}</p> : null}
                {job.estimate && (
                  <p className="font-semibold text-emerald-700">
                    {job.estimate.per === 'hour' ? `${formatCurrency(job.estimate.amount)} la hora` : `Te toca ${formatCurrency(job.estimate.amount)}`}
                  </p>
                )}
                {job.payment && <p className="text-ink-2">{job.payment}{job.collect === false ? ' · no cobrar' : job.collect ? ' · cobrar' : ''}</p>}
              </div>
            </Row>
          )}
        </div>
        {canStart && autoLine ? (
          <div data-auto-start="sheet" className="space-y-0.5 text-center text-[12px]">
            <p className="flex items-center justify-center gap-1.5 font-semibold text-emerald-700">
              <AlarmClock className="h-3.5 w-3.5 flex-shrink-0" /> {autoLine}
            </p>
            <p className="text-ink-3">Si tocas Comenzar antes, empieza con la hora de ahora.</p>
          </div>
        ) : (
          <p className="text-center text-[12px] text-ink-3">
            {canStart ? 'Al tocar Comenzar empieza el trabajo en la app con la hora de ahora.' : 'Primero di de qué compañía es (en la tarjeta).'}
          </p>
        )}
      </div>
    </BottomSheet>
  )
}
