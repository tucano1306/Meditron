'use client'

import { useEffect, useState } from 'react'
import { ChevronRight, FileWarning } from 'lucide-react'
import type { Company } from '@/lib/companies'
import { formatKeyShort } from '@/lib/report-format'
import { loadLostReviews, type LostReviews } from './sheet-photos'

// Trabajos que ya se cotejaron con el reporte (su hoja quedó guardada con
// ellos) y perdieron lo que pagaron: con un toque se leen otra vez sus hojas y
// se recupera, sin buscar la foto.

interface LostReviewsBannerProps {
  readonly company: Company
  readonly refreshTrigger: number
  /** Abre el reporte de pago con estas hojas guardadas */
  readonly onRecover: (photos: string[]) => void
}

const SHOWN = 4

export function LostReviewsBanner({ company, refreshTrigger, onRecover }: LostReviewsBannerProps) {
  const [lost, setLost] = useState<LostReviews | null>(null)
  useEffect(() => {
    let active = true
    void loadLostReviews(company.id).then(result => { if (active) setLost(result.ok ? result.data : null) })
    return () => { active = false }
  }, [company.id, refreshTrigger])

  if (!lost || lost.jobs.length === 0 || lost.photos.length === 0) return null
  const count = lost.jobs.length
  const names = lost.jobs.slice(0, SHOWN).map(job => (job.jobNumber ? `#${job.jobNumber.replace(/^#/, '')}` : formatKeyShort(job.date))).join(', ')
  const more = count > SHOWN ? ` y ${count - SHOWN} más` : ''
  return (
    <button
      type="button"
      onClick={() => onRecover(lost.photos)}
      className="card-depth card-tone-amber flex w-full items-center gap-3 px-4 py-3.5 text-left touch-manipulation"
    >
      <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-amber-500 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_4px_10px_-4px_rgba(180,83,9,0.6)]">
        <FileWarning className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold text-amber-950">Recupera lo que pagaron en {count === 1 ? '1 trabajo' : `${count} trabajos`}</span>
        <span className="mt-0.5 block text-[12px] leading-snug text-amber-900">
          {names}{more}: ya los habías revisado y su hoja quedó guardada, pero perdieron lo que pagaron. Toca y la app lee otra vez sus hojas, sin otra foto.
        </span>
      </span>
      <ChevronRight className="h-4 w-4 flex-shrink-0 text-amber-700" />
    </button>
  )
}
