'use client'

import { formatDecimalHours } from '@/lib/display'
import { useState } from 'react'
import { sheetTotal, type ReportTrip } from '@/lib/payroll-report'
import { formatKeyShort } from '@/lib/report-format'
import { formatCurrency } from '@/lib/utils'
import { JobNumber } from '../JobNumber'
import { formatTimeValue } from '../TimeField'
import { PhotoViewer } from '../ui/PhotoViewer'

// La foto de la hoja con zoom y, debajo, lo que la app leyó de ese trabajo:
// se compara número por número sin cambiar de pantalla.

/** La foto de una hoja lista para verse (quien la abre libera su dirección al cerrarla) */
export interface SheetPhoto {
  readonly id: string
  readonly url: string
}

interface SheetViewerProps {
  readonly photos: readonly SheetPhoto[]
  readonly trip: ReportTrip
  /** La foto con la que se abre */
  readonly start?: number
  readonly onClose: () => void
}

export function SheetViewer({ photos, trip, start = 0, onClose }: SheetViewerProps) {
  const [index, setIndex] = useState(start)
  const when = [
    trip.date ? formatKeyShort(trip.date) : null,
    trip.time ? formatTimeValue(trip.time) : null,
    trip.durationHours === null ? null : `duró ${formatDecimalHours(trip.durationHours)}`,
  ].filter(Boolean).join(' · ')

  return (
    <PhotoViewer
      photos={photos}
      srcOf={photo => photo.url}
      name="Hoja"
      label="Hoja del reporte de pago"
      index={index}
      onIndexChange={setIndex}
      onClose={onClose}
      caption={(
        <div className="text-[13px]">
          <div className="text-[11px] font-semibold text-ink-2">Lo que leyó la app. Compáralo con la hoja:</div>
          <div className="mt-0.5 font-semibold"><JobNumber value={trip.conf} />{when && <span className="font-normal text-ink-2"> · {when}</span>}</div>
          <ul className="mt-1 divide-y divide-ink/[0.06] tabular-nums">
            {trip.lines.map((line, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 py-0.5">
                <span className="min-w-0 truncate">{line.label}{line.hours !== null && line.rate !== null && <span className="text-ink-2"> {formatDecimalHours(line.hours)} @ {formatCurrency(line.rate)}</span>}</span>
                <span className="font-semibold">{formatCurrency(line.amount)}</span>
              </li>
            ))}
            <li className="flex items-baseline justify-between gap-3 py-1 font-bold"><span>Trip Total</span><span>{formatCurrency(sheetTotal(trip))}</span></li>
          </ul>
        </div>
      )}
    />
  )
}
