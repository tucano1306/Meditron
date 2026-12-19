import { Car, CircleAlert } from 'lucide-react'
import { driveTimeInNote, type PayGuide } from '@/lib/pay-guide'
import { round2 } from '@/lib/job-pay'
import { formatCurrency } from '@/lib/utils'

// Debajo de la nota de un trabajo: lo que la app entendió del driving time y
// cuánto suma, o que falta escribir cuántas horas fueron.

/** Ejemplo para la casilla de la nota cuando la compañía paga driving time */
export const DRIVE_NOTE_EXAMPLE = 'Ej: driving time 2 horas'

export function DriveNoteHint({ note, guide, className = '' }: { readonly note: string; readonly guide: PayGuide | null; readonly className?: string }) {
  const drive = guide ? driveTimeInNote(note) : null
  if (!guide || !drive) return null
  if (drive.hours === null) {
    return (
      <p className={`flex items-start gap-1.5 text-[12px] leading-snug text-amber-800 ${className}`}>
        <CircleAlert className="mt-px h-3.5 w-3.5 flex-shrink-0" />
        <span>¿Cuántas horas de driving time? Escríbelas en la nota (por ejemplo, «driving time 2 horas») y se suman al pago.</span>
      </p>
    )
  }
  return (
    <p className={`flex items-start gap-1.5 text-[12px] leading-snug text-emerald-800 ${className}`}>
      <Car className="mt-px h-3.5 w-3.5 flex-shrink-0" />
      <span>Driving time: {drive.hours} h a {formatCurrency(guide.rate)} = <b>{formatCurrency(round2(drive.hours * guide.rate))}</b>, se suma al pago.</span>
    </p>
  )
}
