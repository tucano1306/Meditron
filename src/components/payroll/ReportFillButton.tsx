'use client'

import { FileScan } from 'lucide-react'
import { useReportDraft } from './report-draft'

// Dentro de un trabajo: la foto del reporte de pago llena lo que te pagaron.
// Ya cotejado, queda como un enlace discreto para ver otra vez su revisión (o
// leer la hoja otra vez). Si este trabajo está en una revisión a medias, se
// sigue sin otra foto.

interface ReportFillButtonProps {
  readonly jobId: string
  /** El trabajo ya se cotejó con un reporte */
  readonly filled: boolean
  /** Su revisión quedó guardada: el enlace la enseña en vez de leer la hoja otra vez */
  readonly saved?: boolean
  /** Sin cotejar pero con su hoja del reporte guardada: se lee otra vez, sin otra foto (recupera lo que pagaron) */
  readonly savedSheets?: boolean
  /** `reading`: este trabajo está en la revisión que quedó a medias */
  readonly onClick: (reading: boolean) => void
}

export function ReportFillButton({ jobId, filled, saved = false, savedSheets = false, onClick }: ReportFillButtonProps) {
  const reading = useReportDraft()?.jobIds.includes(jobId) ?? false
  if (filled) {
    return (
      <button type="button" onClick={() => onClick(reading)} className="flex w-full items-center justify-center gap-1.5 py-1.5 text-[12px] font-semibold text-ink-2 hover:text-ink touch-manipulation">
        <FileScan className="h-3.5 w-3.5" />{reading || saved ? 'Ver la revisión del reporte de pago' : 'Leer otra vez el reporte de pago'}
      </button>
    )
  }
  return (
    <button type="button" onClick={() => onClick(reading)} className="flex w-full items-center gap-3 rounded-xl border-2 border-dashed border-brand/[0.45] px-4 py-3 text-left hover:bg-brand/[0.04] touch-manipulation">
      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-brand text-white"><FileScan className="h-4 w-4" /></span>
      <span className="min-w-0">
        <span className="block text-[14px] font-semibold text-ink">{reading ? 'Seguir con la revisión del reporte' : savedSheets ? 'Recuperar lo que pagaron' : 'Llenar con la foto del reporte'}</span>
        <span className="block text-[12px] text-ink-2">{reading ? 'La hoja ya se leyó: sigues donde ibas, sin otra foto' : savedSheets ? 'Su hoja del reporte quedó guardada: la app la lee otra vez, sin tomar otra foto' : 'La app lee la hoja y escribe aquí lo que te pagaron'}</span>
      </span>
    </button>
  )
}
