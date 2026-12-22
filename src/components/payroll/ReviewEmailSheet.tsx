'use client'

import { useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { CheckCircle2, CircleAlert, Eye, Loader2, MapPin, Pencil, Plus, Search, Send } from 'lucide-react'
import { round2 } from '@/lib/job-pay'
import { paidLine, type FaultKind, type PayFault } from '@/lib/pay-faults'
import { greetingName, splitGreeting } from '@/lib/recipient-photo'
import { formatKeyShort } from '@/lib/report-format'
import type { ReportPhotoIds } from '@/lib/report-photos'
import { OTHER_MAX_MISSING, OTHER_TEXT_LIMIT, REVIEW_TEXT_KEYS, type ReviewedJob, type ReviewTexts } from '@/lib/reviewed-pay'
import { formatCurrency } from '@/lib/utils'
import { EmailCopyMe, EmailTo, MAX_EMAIL_JOBS, useEmailSetup } from '../email/EmailFields'
import { EmailPreview } from '../email/EmailPreview'
import { PhotoCropper, RecipientPhotoAsk, RecipientPhotoCard } from '../email/RecipientPhoto'
import { circlePng, recipientOf, rememberPhoto, savedPhoto } from '../email/recipient-photos'
import { ErrorBox, ghostButton, inputClass, labelClass, Notice, primaryButton, sendJson } from '../fare/shared'
import { JobNumber } from '../JobNumber'
import { plural } from '../OwedBanner'
import { PAY_ACCENT } from '../payment/shared'
import { sentLabel } from '../SendJobsEmail'
import { BottomSheet } from '../ui/BottomSheet'
import { ReviewEmailTexts } from './ReviewEmailTexts'
import { loadSheetPhotos } from './sheet-photos'
import { SheetPhotosField } from './SheetPhotosField'

// Pedir a la compañía que revise lo que pagó por debajo de lo acordado: eliges
// qué pedir de cada trabajo y sale un correo en inglés con su número de ticket,
// todos los datos, lo pagado, lo que debe ser, la foto de la hoja y las capturas
// del GPS. Se ve entero antes de enviarlo y se puede modificar lo que dice. La
// cuenta la hace el servidor con los trabajos guardados.

interface ReviewEmailSheetProps {
  readonly companyId: string
  readonly companyName: string
  /** Los trabajos con algo que no cumple lo acordado */
  readonly jobs: readonly ReviewedJob[]
  /** Un trabajo de la compañía para preparar el correo si `jobs` viene vacío */
  readonly setupJobId?: string
  /** Se abrió desde el mismo trabajo: ya va marcado lo que se pide, aunque ya se haya pedido (es el recordatorio) */
  readonly fromJob?: boolean
  readonly onClose: () => void
  /** Se envió: cada trabajo queda con la revisión pedida */
  readonly onSent: () => void
}

/** El correo listo para enviar, como lo armó el servidor */
interface Preview {
  html: string
  /** Lo que dice, ya en inglés */
  texts: ReviewTexts
  /** Lo que propone la app */
  defaults: ReviewTexts
  /** false: no se pudo traducir lo que escribiste y va como está */
  translated: boolean
  /** Lo de "otra cosa" de cada trabajo, ya en inglés */
  others?: Record<string, string>
}

/** Algo que la app no ve, escrito a mano en un trabajo */
interface OtherDraft {
  on: boolean
  text: string
  /** Lo que falta, como se escribió ("" si no se sabe) */
  amount: string
}

const NO_OTHER: OtherDraft = { on: false, text: '', amount: '' }

/** Lo que falta escrito a mano: 0 si está vacío, null si no es un monto */
function otherAmount(amount: string): number | null {
  const clean = amount.trim().replace(',', '.').replace(/^\$/, '')
  if (!clean) return 0
  const value = Number(clean)
  return Number.isFinite(value) && value >= 0 && value <= OTHER_MAX_MISSING ? round2(value) : null
}

/** Lo que se modificó a mano y el texto de la app que había en ese momento */
interface Edits {
  texts: Partial<ReviewTexts>
  from: ReviewTexts
}

const keyOf = (jobId: string, kind: FaultKind) => `${jobId}:${kind}`

/** Si todos ya se pidieron en el mismo ticket, es un recordatorio de ese */
function sharedTicket(jobs: readonly ReviewedJob[]): number | null {
  const ticket = jobs[0]?.ticket ?? null
  return jobs.every(job => job.asked && job.ticket === ticket) ? ticket : null
}

/**
 * De entrada, lo que la app tiene claro y todavía no has pedido. Con `reminder`
 * (desde el mismo trabajo) también va un trabajo ya pedido, con lo que se pidió
 * en su ticket si quedó anotado: el recordatorio pide lo mismo.
 */
function firstChoice(jobs: readonly ReviewedJob[], reminder = false): Set<string> {
  const kindsOf = (job: ReviewedJob): readonly FaultKind[] => {
    if (job.asked && !reminder) return []
    if (job.asked && job.askedKinds) return job.askedKinds
    return job.faults.filter(fault => fault.sure).map(fault => fault.kind)
  }
  const ready = jobs.map(job => ({ job, kinds: kindsOf(job) })).filter(({ kinds }) => kinds.length > 0).slice(0, MAX_EMAIL_JOBS)
  return new Set(ready.flatMap(({ job, kinds }) => kinds.map(kind => keyOf(job.id, kind))))
}

function OtherOption({ value, onChange }: { readonly value: OtherDraft; readonly onChange: (value: OtherDraft) => void }) {
  return (
    <div className={`rounded-lg px-2.5 py-2 ${value.on ? 'bg-ink/[0.05]' : ''}`}>
      <label className="flex cursor-pointer items-start gap-3 touch-manipulation">
        <input type="checkbox" checked={value.on} onChange={() => onChange({ ...value, on: !value.on })} className="mt-0.5 h-5 w-5 flex-shrink-0 accent-brand" />
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-ink">Otra cosa</span>
          <span className="block text-[12px] leading-snug text-ink-2">Algo que la app no ve. Escribe qué está mal: se pasa al inglés.</span>
        </span>
      </label>
      {value.on && (
        <div className="mt-2 space-y-2 pl-8">
          <textarea
            value={value.text}
            maxLength={OTHER_TEXT_LIMIT}
            rows={3}
            placeholder="Ej.: No me pagaron la espera de 1 hora en el aeropuerto"
            onChange={event => onChange({ ...value, text: event.target.value })}
            className={`${inputClass} !mt-0 text-[14px]`}
          />
          <label className="flex items-center gap-2 text-[12px] font-semibold text-ink">
            Cuánto falta
            <input
              inputMode="decimal"
              autoComplete="off"
              placeholder="Opcional"
              value={value.amount}
              onChange={event => onChange({ ...value, amount: event.target.value.replaceAll(/[^\d.,$]/g, '') })}
              className={`${inputClass} !mt-0 !w-28 text-right tabular-nums`}
            />
          </label>
          {otherAmount(value.amount) === null && <p className="text-[12px] font-semibold text-red-600">Escribe el monto en dólares, por ejemplo 45.50</p>}
        </div>
      )}
    </div>
  )
}

/** La foto de quien recibe el correo, como va en la vista previa */
interface RecipientPhotoChoice {
  /** A quién va: el primer correo de «Para» */
  readonly recipient: string
  /** Como se guarda (cuadrada, JPEG) y como va en el correo (redonda, PNG); null: sin foto */
  readonly square: string | null
  readonly png: string | null
}

/** "#260-269" → "260269": para comparar números de trabajo como se escriban */
const plainNumber = (value: string) => value.toLowerCase().replaceAll(/[^a-z0-9]/g, '')
/** Desde cuántos caracteres se busca */
const MIN_SEARCH = 3

/** Cómo está el trabajo: si ya se cotejó con el reporte o ya se cobró */
function jobState(job: ReviewedJob): string {
  if (!job.reviewed) return 'Sin cotejar con el reporte'
  return `${formatCurrency(job.paid)}${job.collected ? ' · Ya cobrado' : ''}`
}

/**
 * Escribes el número del trabajo y se busca entre todos los de la compañía. Si
 * el número es exacto se agrega solo; si no, sale para tocarlo.
 */
function JobSearch({ companyId, added, first, onAdd }: {
  readonly companyId: string
  /** Los que ya van en el correo */
  readonly added: readonly ReviewedJob[]
  readonly first: boolean
  readonly onAdd: (job: ReviewedJob) => void
}) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<{ typed: string; jobs: ReviewedJob[] } | null>(null)
  /** El error de la última búsqueda, con lo que se buscó */
  const [failed, setFailed] = useState<{ typed: string; error: string } | null>(null)
  const typed = plainNumber(query)
  const error = failed?.typed === typed ? failed.error : null
  const addedRef = useRef(added)
  const onAddRef = useRef(onAdd)
  useEffect(() => { addedRef.current = added; onAddRef.current = onAdd })

  useEffect(() => {
    if (typed.length < MIN_SEARCH) return
    let active = true
    const timer = setTimeout(() => {
      void sendJson<ReviewedJob[]>(`/api/companies/${companyId}/reviewed?job=${encodeURIComponent(typed)}`, 'GET').then(response => {
        if (!active) return
        if (!response.ok) { setFailed({ typed, error: response.error }); return }
        const fresh = response.data.filter(job => !addedRef.current.some(item => item.id === job.id))
        const exact = fresh.filter(job => plainNumber(job.jobNumber ?? '') === typed)
        // El número completo: se agrega solo
        if (exact.length === 1) { onAddRef.current(exact[0]); setQuery(''); setResult(null); return }
        setResult({ typed, jobs: response.data })
      })
    }, 350)
    return () => { active = false; clearTimeout(timer) }
  }, [companyId, typed])

  const current = result?.typed === typed ? result.jobs : null
  const found = (current ?? []).filter(job => !added.some(item => item.id === job.id))
  const already = current !== null && current.length > 0 && found.length === 0
  const add = (job: ReviewedJob) => { onAdd(job); setQuery(''); setResult(null) }

  return (
    <div className="mt-3">
      <label htmlFor="review-job-search" className={labelClass}>{first ? 'Número del trabajo' : 'Agregar otro trabajo'}</label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 mt-0.5 h-4 w-4 -translate-y-1/2 text-ink-3" />
        <input
          id="review-job-search"
          type="search"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Ej.: 260269"
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && found.length > 0) { event.preventDefault(); add(found[0]) } }}
          className={`${inputClass} pl-9 tabular-nums`}
          style={{ fontSize: '16px' }}
        />
      </div>
      {typed.length >= MIN_SEARCH && current === null && !error && <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Buscando…</p>}
      {found.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {found.map(job => (
            <li key={job.id}>
              <button type="button" onClick={() => add(job)} className="flex w-full items-center gap-3 rounded-xl border border-ink/[0.12] px-3 py-2.5 text-left hover:bg-ink/[0.03] touch-manipulation">
                <span className="min-w-0 flex-1">
                  <JobNumber value={job.jobNumber ?? ''} className="text-ink" />
                  <span className="block text-[12px] text-ink-2">{formatKeyShort(job.date)} · {jobState(job)}</span>
                </span>
                <span className="flex flex-shrink-0 items-center gap-1 text-[13px] font-semibold text-brand"><Plus className="h-4 w-4" />Agregar</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {current !== null && found.length === 0 && (
        <p className="mt-2 text-[12px] text-ink-2">{already ? 'Ese trabajo ya va en el correo.' : `No hay un trabajo terminado de esta compañía con el número ${query.trim()}.`}</p>
      )}
      {error && <p className="mt-2 text-[12px] font-semibold text-red-600">{error}</p>}
    </div>
  )
}

function FaultOption({ fault, checked, onChange }: { readonly fault: PayFault; readonly checked: boolean; readonly onChange: () => void }) {
  return (
    <label className={`flex cursor-pointer items-start gap-3 rounded-lg px-2.5 py-2 touch-manipulation ${checked ? 'bg-ink/[0.05]' : 'hover:bg-ink/[0.03]'}`}>
      <input type="checkbox" checked={checked} onChange={onChange} className="mt-0.5 h-5 w-5 flex-shrink-0 accent-brand" />
      <span className="min-w-0 flex-1 text-[12px] leading-snug text-ink-2">
        <span className="flex items-baseline justify-between gap-3 text-[14px] font-semibold text-ink">
          <span className="min-w-0">{fault.name}</span>
          <span className="flex-shrink-0 tabular-nums">{formatCurrency(fault.missing)}</span>
        </span>
        <span className="mt-0.5 block">{paidLine(fault)}</span>
        <span className="block">Acordado: {fault.due}</span>
        {fault.why && <span className="mt-0.5 block font-semibold text-amber-800">{fault.why}</span>}
      </span>
    </label>
  )
}

export function ReviewEmailSheet({ companyId, companyName, jobs, setupJobId, fromJob = false, onClose, onSent }: ReviewEmailSheetProps) {
  // La lista con la que se abrió (y los que agregues): al enviar se actualiza la de atrás y aquí no debe cambiar
  const [list, setList] = useState(jobs)
  const [setupJob] = useState(() => jobs[0]?.id ?? setupJobId ?? '')
  const { setup, loadError, to, setTo } = useEmailSetup('hourly', setupJob)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => firstChoice(list, fromJob))
  // Desde el trabajo, si la app no ve nada que no cumpla lo acordado (o en su ticket se pidió solo otra cosa), se abre «Otra cosa» para escribirlo
  const [others, setOthers] = useState<Readonly<Record<string, OtherDraft>>>(() => (fromJob
    ? Object.fromEntries(jobs.filter(job => job.faults.length === 0 || (job.asked && job.askedKinds?.length === 0)).map(job => [job.id, { ...NO_OTHER, on: true }]))
    : {}))
  /** Lo de "otra cosa" ya en inglés, con el texto del que salió */
  const [english, setEnglish] = useState<Readonly<Record<string, { text: string; english: string }>>>({})
  /** El número escrito a mano; null: el que propone la app */
  const [typedTicket, setTypedTicket] = useState<string | null>(null)
  const [edits, setEdits] = useState<Edits | null>(null)
  /** Modificando lo que dice el correo */
  const [draft, setDraft] = useState<ReviewTexts | null>(null)
  const [copyMe, setCopyMe] = useState(true)
  const [photos, setPhotos] = useState<ReportPhotoIds | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  /** La foto de quien recibe el correo, la que va en la vista previa (null: sin foto) */
  const [photo, setPhoto] = useState<RecipientPhotoChoice | null>(null)
  /** Preguntando, antes de enviar sin foto, si va la foto de quien lo recibe */
  const [asking, setAsking] = useState(false)
  /** La foto recién tomada o elegida, para acomodarla en el círculo */
  const [cropping, setCropping] = useState<File | null>(null)
  /** Poniendo o quitando la foto en la vista previa */
  const [photoBusy, setPhotoBusy] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<{ recipients: string[]; copiedTo: string | null; ticket: number } | null>(null)

  const userId = useSession().data?.user?.id ?? null
  useEffect(() => {
    let active = true
    void loadSheetPhotos(userId, list).then(result => { if (active) setPhotos(result.ok ? result.data : {}) })
    return () => { active = false }
  }, [userId, list])

  // Cada paso empieza arriba: ahí salen los avisos
  const top = useRef<HTMLDivElement>(null)
  const editing = draft !== null
  const choosing = asking || cropping !== null
  useEffect(() => { top.current?.parentElement?.scrollTo({ top: 0 }) }, [preview, editing, sent, choosing])

  const otherOf = (jobId: string) => {
    const draft = others[jobId] ?? NO_OTHER
    const text = draft.text.trim()
    return draft.on && text ? { text, missing: otherAmount(draft.amount) } : null
  }
  const review = list
    .map(job => ({ jobId: job.id, faults: job.faults.filter(fault => chosen.has(keyOf(job.id, fault.kind))), other: otherOf(job.id) }))
    .filter(({ faults, other }) => faults.length > 0 || other !== null)
  const badAmount = review.some(({ other }) => other !== null && other.missing === null)
  /** Lo que falta para poder ver el correo, dicho claro */
  const missingStep = list.length === 0 ? 'Escribe el número del trabajo para agregarlo.'
    : review.length === 0 ? 'Escribe qué está mal en «Otra cosa» (o marca qué pedir).'
      : badAmount ? 'Revisa el monto de lo que falta.'
        : !to.trim() ? 'Escribe a quién va el correo.'
          : null
  const total = round2(review.reduce((sum, { faults, other }) => sum + faults.reduce((part, fault) => part + fault.missing, 0) + (other?.missing ?? 0), 0))
  const addJob = (job: ReviewedJob) => {
    setList(current => (current.some(item => item.id === job.id) ? current : [...current, job]))
    setOthers(current => ({ ...current, [job.id]: { ...(current[job.id] ?? NO_OTHER), on: true } }))
  }
  const removeJob = (jobId: string) => setList(current => current.filter(job => job.id !== jobId))
  const tooMany = review.length > MAX_EMAIL_JOBS
  const reminder = sharedTicket(list.filter(job => review.some(({ jobId }) => jobId === job.id)))
  const ticket = Number(typedTicket ?? reminder ?? setup?.ticket?.next ?? 1)

  const toggle = (key: string) => setChosen(current => {
    const next = new Set(current)
    if (!next.delete(key)) next.add(key)
    return next
  })

  const request = <T,>(extra: Record<string, unknown>) => sendJson<T>('/api/job-email', 'POST', {
    kind: 'hourly', companyId, to, copyMe, ticket, ...extra,
    review: review.map(({ jobId, faults, other }) => ({
      jobId, kinds: faults.map(fault => fault.kind),
      ...(other ? { other: { text: other.text, missing: other.missing ?? 0, ...(english[jobId]?.text === other.text ? { english: english[jobId].english } : {}) } } : {}),
    })),
  })

  const recipient = recipientOf(to)
  /** La foto de quien lo recibe: la que se eligió aquí o, si no, la guardada en este teléfono */
  const photoFor = (who: string | null): string | null => {
    if (!who) return null
    if (photo?.recipient === who) return photo.square
    return userId ? savedPhoto(userId, who) : null
  }

  /**
   * Arma el correo; `written` es lo recién escrito, que falta pasar al inglés.
   * `square`: la foto de quien lo recibe (sin pasarla, la de siempre).
   */
  const prepare = async (texts: Partial<ReviewTexts>, written: readonly (keyof ReviewTexts)[], square: string | null = photoFor(recipient)) => {
    setSending(true)
    setError(null)
    // Redonda para el correo; si la guardada no se puede abrir, va sin foto
    const png = square ? await circlePng(square).catch(() => null) : null
    const response = await request<Preview>({ texts, written, preview: true, ...(png ? { recipientPhoto: png } : {}) })
    setSending(false)
    if (!response.ok) { setError(response.error); return }
    setPhoto(recipient ? { recipient, square: png ? square : null, png } : null)
    const translatedOthers = response.data.others ?? {}
    setEnglish(Object.fromEntries(review.flatMap(({ jobId, other }) => (other && translatedOthers[jobId] ? [[jobId, { text: other.text, english: translatedOthers[jobId] }]] : []))))
    setPreview(response.data)
    setDraft(null)
    return response.data
  }

  const applyDraft = async (ready: Preview, value: ReviewTexts) => {
    const own = REVIEW_TEXT_KEYS.filter(key => value[key].trim() && value[key].trim() !== ready.defaults[key])
    const next = await prepare(Object.fromEntries(own.map(key => [key, value[key].trim()])), own.filter(key => value[key].trim() !== ready.texts[key]))
    if (next) setEdits(own.length > 0 ? { texts: Object.fromEntries(own.map(key => [key, next.texts[key]])), from: next.defaults } : null)
  }

  const send = async () => {
    setSending(true)
    setError(null)
    setAsking(false)
    const response = await request<{ recipients: string[]; copiedTo: string | null }>({ texts: edits?.texts ?? {}, ...(photo?.png ? { recipientPhoto: photo.png } : {}) })
    setSending(false)
    if (!response.ok) { setError(response.error); return }
    setPreview(null)
    setSent({ ...response.data, ticket })
    onSent()
  }

  /** Pone otra foto (o la quita: null) y vuelve a armar el correo para verla */
  const changePhoto = async (square: string | null) => {
    setCropping(null)
    setAsking(false)
    setPhotoBusy(true)
    const ready = await prepare(edits?.texts ?? {}, [], square)
    setPhotoBusy(false)
    // Queda guardada para los próximos correos a esa persona (o se olvida)
    if (ready && recipient && userId && !rememberPhoto(userId, recipient, square)) {
      setError('La foto va en este correo, pero este teléfono no tiene espacio para guardarla.')
    }
  }

  const back = () => {
    setError(null)
    if (cropping) setCropping(null)
    else if (asking) setAsking(false)
    else if (draft) setDraft(null)
    else setPreview(null)
  }
  // Lo escrito a mano no cambia solo: si después se pidió otra cosa, hay que mirarlo
  const outdated = preview !== null && edits !== null && REVIEW_TEXT_KEYS.some(key => edits.from[key] !== preview.defaults[key])
  const withoutPhoto = photos === null ? 0 : review.filter(({ jobId }) => (photos[jobId] ?? []).length === 0).length

  let body: React.ReactNode
  let footer: React.ReactNode
  if (sent) {
    body = (
      <div className="py-4 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
        <div className="mt-3 text-[17px] font-bold text-ink">Ticket #{sent.ticket} enviado</div>
        <p className="mt-1 break-words text-[13px] text-ink-2">
          A {sent.recipients.join(', ')}{sent.copiedTo ? `. Te llegó una copia a ${sent.copiedTo}.` : '.'} {review.length === 1 ? 'El trabajo queda' : `Los ${review.length} trabajos quedan`} con la corrección pendiente hasta que la marques resuelta.
        </p>
      </div>
    )
    footer = <button type="button" onClick={onClose} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>Listo</button>
  } else if (loadError) {
    body = <p className="py-6 text-center text-[14px] text-red-600">{loadError}</p>
  } else if (!setup) {
    body = <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin text-ink-3" /></div>
  } else if (!setup.configured) {
    body = <p className="py-6 text-center text-[14px] text-ink-2">El envío de correos no está configurado en el servidor de la app.</p>
  } else if (preview && cropping) {
    body = <PhotoCropper file={cropping} onDone={square => void changePhoto(square)} onCancel={() => setCropping(null)} />
  } else if (preview && asking) {
    const { greeting } = splitGreeting(preview.texts.opening)
    body = (
      <div className="space-y-3">
        <RecipientPhotoAsk name={greetingName(preview.texts.opening)} greeting={greeting} email={recipient} onPick={setCropping} />
        {error && <ErrorBox text={error} />}
      </div>
    )
    footer = (
      <>
        <button type="button" onClick={back} disabled={sending} className={ghostButton}>Volver</button>
        <button type="button" onClick={() => void send()} disabled={sending} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {sending ? 'Enviando…' : 'Enviar sin foto'}
        </button>
      </>
    )
  } else if (preview && draft) {
    body = (
      <div className="space-y-4">
        <ReviewEmailTexts value={draft} defaults={preview.defaults} disabled={sending} onChange={setDraft} />
        {error && <ErrorBox text={error} />}
      </div>
    )
    footer = (
      <>
        <button type="button" onClick={back} disabled={sending} className={ghostButton}>Cancelar</button>
        <button type="button" onClick={() => void applyDraft(preview, draft)} disabled={sending} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
          {sending ? 'Preparando el correo…' : 'Ver cómo queda'}
        </button>
      </>
    )
  } else if (preview) {
    body = (
      <div className="space-y-3">
        <p className="text-[13px] leading-relaxed text-ink-2">Así le va a llegar a <b className="break-words text-ink">{to}</b>, en inglés. Si quieres cambiar lo que dice, toca <b className="text-ink">Modificar</b>.</p>
        {!preview.translated && (
          <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>No se pudo pasar al inglés lo que escribiste: va como está. Si quedó en español, modifícalo.</Notice>
        )}
        {outdated && (
          <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>Cambiaste lo que pides después de modificar el texto. Revisa que los montos y el ticket que escribiste sigan bien.</Notice>
        )}
        {withoutPhoto > 0 && (
          <Notice tone="warn" icon={<CircleAlert className="h-4 w-4" />}>{withoutPhoto === 1 ? 'Un trabajo va' : `${withoutPhoto} trabajos van`} sin la foto de la hoja.</Notice>
        )}
        {error && <ErrorBox text={error} />}
        <RecipientPhotoCard
          name={greetingName(preview.texts.opening)}
          photo={photo?.square ?? null}
          busy={sending}
          onPick={setCropping}
          onRemove={() => void changePhoto(null)}
        />
        <div className="-mx-5 border-y border-ink/[0.12]">
          <div className="px-5 py-2.5 text-[13px] text-ink-2">Asunto: <span className="break-words font-semibold text-ink">{preview.texts.subject}</span></div>
          <EmailPreview subject={preview.texts.subject} html={preview.html} />
        </div>
      </div>
    )
    footer = (
      <>
        <button type="button" onClick={() => { setError(null); setDraft(preview.texts) }} disabled={sending} className={`${ghostButton} flex items-center gap-1.5`}><Pencil className="h-4 w-4" />Modificar</button>
        {/* Sin la foto de quien lo recibe, antes de enviar se pregunta si va */}
        <button type="button" onClick={() => { if (photo?.png) void send(); else { setError(null); setAsking(true) } }} disabled={sending} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {photoBusy ? 'Armando el correo…' : sending ? 'Enviando…' : 'Enviar'}
        </button>
      </>
    )
  } else {
    body = (
      <div className="space-y-4">
        <EmailTo value={to} onChange={setTo} />
        <section>
          <h3 className="text-[12px] font-semibold text-ink">Qué pides que revisen</h3>
          <ul className="mt-1 space-y-3">
            {list.map(job => (
              <li key={job.id} className="rounded-xl border border-ink/[0.12] p-2">
                <div className="flex flex-wrap items-baseline gap-x-2 px-2.5 pt-1 text-[12px] text-ink-2">
                  {job.jobNumber ? <JobNumber value={job.jobNumber} className="text-ink" /> : <b className="text-[14px] text-ink">Sin número</b>}
                  {formatKeyShort(job.date)}
                  {(!job.reviewed || job.collected) && <span>· {jobState(job)}</span>}
                  <button type="button" onClick={() => removeJob(job.id)} className="ml-auto rounded-md px-2 py-1 text-[12px] font-semibold text-ink-2 hover:bg-ink/[0.06] touch-manipulation">Quitar</button>
                </div>
                {job.asked && <div className="px-2.5 text-[12px] font-semibold text-emerald-700">Ya pediste su revisión{job.ticket === null ? '' : ` · Ticket #${job.ticket}`}{job.emailedAt ? ` · ${sentLabel(job.emailedAt)}` : ''}</div>}
                <div className="mt-1 space-y-1">
                  {job.faults.length === 0 && <p className="px-2.5 text-[12px] text-ink-2">{job.reviewed ? 'La app no ve nada que no cumpla lo acordado en este trabajo.' : 'Todavía no está cotejado con el reporte: escribe qué está mal.'}</p>}
                  {job.faults.map(fault => (
                    <FaultOption key={fault.kind} fault={fault} checked={chosen.has(keyOf(job.id, fault.kind))} onChange={() => toggle(keyOf(job.id, fault.kind))} />
                  ))}
                  <OtherOption value={others[job.id] ?? NO_OTHER} onChange={value => setOthers(current => ({ ...current, [job.id]: value }))} />
                </div>
                <div className="mt-2 border-t border-ink/[0.08] px-2.5 pb-1 pt-2.5">
                  <SheetPhotosField jobId={job.id} photos={photos && (photos[job.id] ?? [])} onChange={ids => setPhotos(current => ({ ...current, [job.id]: ids }))} />
                  <p className="mt-2 flex items-center gap-1.5 text-[12px] text-ink-2">
                    <MapPin className="h-3.5 w-3.5 flex-shrink-0" />
                    {job.gpsPhotos === 0 ? 'Este trabajo no tiene foto del GPS' : job.gpsPhotos === 1 ? 'La foto del GPS también va' : `Las ${job.gpsPhotos} fotos del GPS también van`}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {list.length === 0 && <p className="mt-1 text-[13px] text-ink-2">Escribe el número del trabajo del que pides la revisión.</p>}
          <JobSearch companyId={companyId} added={list} first={list.length === 0} onAdd={addJob} />
        </section>
        <div>
          <label htmlFor="review-ticket" className={labelClass}>Número de ticket</label>
          <div className="flex items-center gap-3">
            <input
              id="review-ticket"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={typedTicket ?? String(ticket)}
              onChange={event => setTypedTicket(event.target.value.replaceAll(/\D/g, ''))}
              className={`${inputClass} !w-24 flex-shrink-0 text-center font-bold tabular-nums`}
              style={{ fontSize: '17px' }}
            />
            <p className="mt-1 min-w-0 flex-1 text-[12px] leading-snug text-ink-2">
              {reminder !== null && ticket === reminder ? `Ya pediste esto en el ticket #${reminder}: va como recordatorio.`
                : setup.ticket?.last ? `El último que enviaste fue el #${setup.ticket.last}.`
                  : 'Si ya mandaste otros por tu cuenta, pon el número que sigue. Después la app lleva la cuenta.'}
            </p>
          </div>
        </div>
        <p className="rounded-xl bg-ink/[0.04] px-3 py-2.5 text-[12px] leading-relaxed text-ink-2">
          El correo va en inglés, con todos los datos del trabajo y las fotos. Antes de enviarlo lo ves completo y puedes modificar lo que dice. Las notas del trabajo y las propinas en cash no se envían.
        </p>
        <EmailCopyMe checked={copyMe} onChange={setCopyMe} email={setup.senderEmail} />
        {tooMany && <ErrorBox text={`Se pueden pedir hasta ${MAX_EMAIL_JOBS} trabajos por correo`} />}
        {error && <ErrorBox text={error} />}
        {missingStep && <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] font-semibold text-amber-900"><CircleAlert className="mt-0.5 h-4 w-4 flex-shrink-0" />{missingStep}</p>}
      </div>
    )
    footer = (
      <button type="button" onClick={() => void prepare(edits?.texts ?? {}, [])} disabled={sending || photos === null || review.length === 0 || badAmount || tooMany || !to.trim() || !(ticket > 0)} className={primaryButton} style={{ backgroundColor: PAY_ACCENT }}>
        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />}
        {sending ? 'Preparando el correo…' : total > 0 ? `Ver el correo · faltan ${formatCurrency(total)}` : 'Ver el correo antes de enviar'}
      </button>
    )
  }

  return (
    <BottomSheet title={preview && choosing ? 'Foto de quien recibe el correo' : draft ? 'Modificar el correo' : 'Pedir revisión por correo'} subtitle={`${companyName} · ${plural(list.length, 'trabajo', 'trabajos')}`} stacked wide locked={sending} onClose={onClose} onBack={preview ? back : undefined} footer={footer}>
      <div ref={top} />
      {body}
    </BottomSheet>
  )
}
