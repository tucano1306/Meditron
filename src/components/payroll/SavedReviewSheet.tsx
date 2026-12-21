'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useSession } from 'next-auth/react'
import { BadgeCheck, FileSearch, Info, Loader2, ScanText, ShieldCheck } from 'lucide-react'
import { formatKeyShort } from '@/lib/report-format'
import type { SavedReview } from '@/lib/reviewed-pay'
import { formatCurrency, formatShortDateFlorida } from '@/lib/utils'
import { CompareTable } from '../CompareTable'
import { ErrorBox, ghostButton, primaryButton, sendJson } from '../fare/shared'
import { PAY_ACCENT } from '../payment/shared'
import { BottomSheet } from '../ui/BottomSheet'
import { FaultList } from './FaultList'
import { StatusPill } from './ReportTripCard'
import { ReviewEmailButton } from './ReviewEmailButton'
import { loadSheetPhotos, sheetPhotoSrc } from './sheet-photos'
import { SheetPhotosField, type SheetPhotosTexts } from './SheetPhotosField'
import { SheetViewer } from './SheetViewer'

// La revisión de un trabajo ya cotejado con el reporte de pago, como quedó
// guardada: la foto de su hoja con lo que leyó la app y lo tuyo frente a lo que
// pagaron. Se abre desde el trabajo; leer la hoja otra vez queda a un toque y,
// si pagaron de menos, pedir por correo que lo revisen (o recordarlo).

const PHOTO_TEXTS: SheetPhotosTexts = {
  kept: count => `${count === 1 ? 'Tócala' : 'Toca una'} para verla grande, con lo que leyó la app debajo.`,
  missing: 'La foto de esta hoja no quedó guardada. Ponla para tenerla aquí con su revisión:',
}

type Loaded = { ok: true; review: SavedReview } | { ok: false; error: string }
type Photos = { ok: true; ids: string[] } | { ok: false; error: string }

/** Lo que queda de la revisión: si ya está comprobado, si no hay nada que reclamar o si ya lo corrigieron */
function Verdict({ review }: { readonly review: SavedReview }) {
  const { comparison, resolved, asked, ticket } = review
  if (resolved) {
    return <p className="flex items-start gap-1.5 text-[12px] font-semibold text-emerald-800"><BadgeCheck className="mt-px h-3.5 w-3.5 flex-shrink-0" />La compañía ya lo corrigió: lo que dice esta hoja ya no cuenta</p>
  }
  if (comparison.claim <= 0) {
    return <p className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-800"><BadgeCheck className="h-3.5 w-3.5 flex-shrink-0" />Revisado: no hay nada que reclamar</p>
  }
  let next = ''
  if (asked) next = `Ya pediste que lo revisen${ticket === null ? '' : ` (ticket #${ticket})`}.`
  else if (comparison.status === 'short' && comparison.faults.every(fault => !fault.sure)) {
    next = 'Pregúntale a la compañía con la hoja en la mano: puede haber una razón que la hoja no dice, como un descanso sin pago, los minutos antes de la recogida o un tiempo acordado.'
  }
  return (
    <p className="rounded-lg bg-red-50 px-2.5 py-2 text-[12px] leading-relaxed text-red-900">
      <b>Diferencia comprobada: pagaron {formatCurrency(comparison.claim)} menos.</b> {next}
    </p>
  )
}

function ReviewView({ review, photos, email }: { readonly review: SavedReview; readonly photos: ReactNode; readonly email: ReactNode }) {
  const { comparison, resolved, asked } = review
  const faults = resolved ? [] : comparison.faults.filter(fault => fault.sure)
  const reasons = resolved ? [] : comparison.reasons
  return (
    <div className="space-y-5">
      <section className="rounded-2xl bg-hero p-4 text-white">
        <div className="text-[12px] font-semibold text-white/80">Cotejado el {formatShortDateFlorida(review.reconciledAt)}</div>
        <div className="mt-2 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12px] text-white/80">Te pagaron</div>
            <div className="mt-0.5 text-[30px] font-bold leading-none tabular-nums">{formatCurrency(comparison.paid)}</div>
          </div>
          {resolved
            ? <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"><BadgeCheck className="h-3 w-3" />Ya lo corrigieron</span>
            : <span className="flex-shrink-0"><StatusPill comparison={comparison} audit={{ unread: null, verdict: comparison.claim > 0 ? 'proven' : 'ok' }} /></span>}
        </div>
        <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-white/20 pt-3 text-[13px]">
          <span className="text-white/80">Tienes anotado</span>
          <span className="font-bold tabular-nums">{formatCurrency(comparison.registered)}</span>
        </div>
      </section>

      <section className="space-y-2">
        <h3 className="flex items-center gap-1.5 text-[14px] font-bold text-ink"><FileSearch className="h-4 w-4 text-brand" />La hoja del reporte</h3>
        {photos}
      </section>

      <section className="space-y-2.5">
        <h3 className="flex items-center gap-1.5 text-[14px] font-bold text-ink"><ShieldCheck className="h-4 w-4 text-brand" />Tu trabajo frente a la hoja</h3>
        <div className="overflow-hidden rounded-lg bg-ink/[0.03]">
          <CompareTable lines={comparison.lines} registered={comparison.registered} paid={comparison.paid} />
        </div>
        <FaultList faults={faults} />
        {reasons.length > 0 && (
          <div className="rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-900">
            <span className="flex items-center gap-1.5 font-semibold"><Info className="h-3.5 w-3.5" />Por qué no cuadra</span>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
          </div>
        )}
        <Verdict review={review} />
        {!resolved && (comparison.claim > 0 || asked) && email}
      </section>
    </div>
  )
}

interface SavedReviewSheetProps {
  readonly job: { readonly id: string; readonly jobNumber: string | null; readonly date: string }
  readonly companyId: string
  readonly companyName: string
  /** Leer la hoja otra vez: abre la revisión del reporte */
  readonly onReadAgain: () => void
  /** Se pidió la revisión por correo: refrescar el trabajo */
  readonly onSent?: () => void
  readonly onClose: () => void
}

export function SavedReviewSheet({ job, companyId, companyName, onReadAgain, onSent, onClose }: SavedReviewSheetProps) {
  const { id, jobNumber, date } = job
  const userId = useSession().data?.user?.id ?? null
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [photos, setPhotos] = useState<Photos | null>(null)
  /** La foto de la hoja que se está viendo grande */
  const [viewing, setViewing] = useState<number | null>(null)
  /** El correo para pedir la revisión está abierto encima */
  const [emailOpen, setEmailOpen] = useState(false)
  /** Para cargarla otra vez después de pedir la revisión (queda con su ticket) */
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let active = true
    void sendJson<SavedReview>(`/api/payroll-report/saved?jobId=${encodeURIComponent(id)}`, 'GET').then(result => {
      if (active) setLoaded(result.ok ? { ok: true, review: result.data } : { ok: false, error: result.error })
    })
    return () => { active = false }
  }, [id, reload])

  // Si no está en el servidor y la revisión sigue en el teléfono con su hoja, se guarda ahora
  useEffect(() => {
    let active = true
    void loadSheetPhotos(userId, [{ id, jobNumber }]).then(result => {
      if (active) setPhotos(result.ok ? { ok: true, ids: result.data[id] ?? [] } : { ok: false, error: result.error })
    })
    return () => { active = false }
  }, [userId, id, jobNumber])

  const ids = photos?.ok ? photos.ids : []
  const number = jobNumber ? `#${jobNumber.replace(/^#/, '')}` : null
  const field = photos && !photos.ok
    ? <p role="alert" className="text-[12px] text-red-600">No se pudo cargar la foto de la hoja: {photos.error}</p>
    : <SheetPhotosField jobId={id} photos={photos ? ids : null} onChange={next => setPhotos({ ok: true, ids: next })} onView={setViewing} texts={PHOTO_TEXTS} />

  return (
    <BottomSheet
      title="Revisión del reporte"
      subtitle={[companyName, number, formatKeyShort(date.slice(0, 10))].filter(Boolean).join(' · ')}
      stacked
      wide
      // Con el correo abierto encima, Escape es del correo
      locked={emailOpen}
      // Con la hoja abierta encima, Escape cierra la foto y no la revisión
      onClose={viewing === null ? onClose : () => setViewing(null)}
      footer={(
        <>
          <button type="button" onClick={onReadAgain} className={`${ghostButton} inline-flex items-center gap-1.5`}><ScanText className="h-4 w-4" />Leer otra vez</button>
          <button type="button" onClick={onClose} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>Listo</button>
        </>
      )}
    >
      {loaded === null && (
        <p className="flex items-center justify-center gap-2 py-10 text-[13px] text-ink-2" aria-live="polite"><Loader2 className="h-4 w-4 animate-spin text-brand" />Abriendo la revisión…</p>
      )}
      {loaded && !loaded.ok && <ErrorBox text={loaded.error} />}
      {loaded?.ok && (
        <ReviewView
          review={loaded.review}
          photos={field}
          email={<ReviewEmailButton companyId={companyId} companyName={companyName} jobId={id} onOpenChange={setEmailOpen} onSent={() => { setReload(n => n + 1); onSent?.() }} />}
        />
      )}
      {loaded?.ok && viewing !== null && ids.length > 0 && (
        <SheetViewer photos={ids.map(photo => ({ id: photo, url: sheetPhotoSrc(photo) }))} trip={loaded.review.trip} start={Math.min(viewing, ids.length - 1)} onClose={() => setViewing(null)} />
      )}
    </BottomSheet>
  )
}
