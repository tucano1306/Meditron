'use client'

import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import {
  AlertTriangle, ArrowLeft, ArrowRightLeft, Building2, Bus, CalendarDays, Check, ChevronRight, Clock, Copy, Hash, Loader2, NotebookPen, Pencil, Plus, Receipt, Tag, Trash2, User, Wallet, X,
} from 'lucide-react'
import { formatCurrency, floridaShiftToUTC, getFloridaDateComponents, getFloridaDateString } from '@/lib/utils'
import { formatKeyLong } from '@/lib/report-format'
import { formatHM, shownColor } from '@/lib/display'
import {
  isCoveredByDayPay, isEndPending, JOB_EXTRAS, jobEarned, jobPay, jobTitle, methodLabel, PAYMENT_METHODS, ratePerHour, vehicleLabel, vehicleOptions,
  type JobExtraKey, type PaymentJob, type PaymentMethod, type PaymentStatus,
} from '@/lib/payment-jobs'
import { applyPlan, fareExtras, fareRefunds, isBaseCharge, round2, sumAmounts, withFareExtras, type FareCharge, type JobFareInfo } from '@/lib/fare-share'
import { tripExpensesOf } from '@/lib/trip-expenses'
import { describePay, paysPerDay, suggestedAmount, type PayCompany } from '@/lib/pay-companies'
import { PayAmountField, plannedAmount, useDayCovered } from './PayAmountField'
import { CollectWithPhoto, jobHoursLabel, METHOD_ICONS, PAY_ACCENT } from './shared'
import { TimeField } from '../TimeField'
import { MoveToHourly } from './MoveToHourly'
import { SendJobsButton } from '../SendJobsEmail'
import { FareSection } from '../fare/FareSection'
import { BackToReport } from '../payroll/BackToReport'
import { ChargeLinesInput, chargeDraftsOf, chargesOf, TripDetailsFields, withoutFareExtras, type ChargeDraft, type TripDetailKey } from '../fare/FareFields'
import { Segmented } from '../fare/shared'
import { moveMessage } from '@/lib/move-to-hourly'
import { JobFuelView, useJobFuel } from '../fuel/JobFuelCard'
import { TipBadge } from './TipBadge'
import { RepeatClientLine } from '../history/RepeatClientLine'
import { VehicleRow, useVehicleTypes } from './VehicleRow'
import { useProfile } from '@/hooks/useProfile'
import { offersDrivingTools } from '@/lib/work-profiles'
import { JobQuickCard } from './JobQuickCard'
import { CollectDetail } from './CollectDetail'
import { TipsToggle, useTipsSwitch } from '../TipsToggle'
import { EditHint, TapToEdit } from '../TapToEdit'
import { PassengerRatingCard } from '../PassengerRating'
import { AutoSaveBar } from '../ui/AutoSaveBar'
import { usePublishExit, useSaveOnExit } from '@/hooks/useSaveOnExit'
import { useStackedEscape } from '@/hooks/useStackedEscape'
import { changedParts, savedMessage, type ChangeField, type ExitState } from '@/lib/auto-save'
import {
  TripSection, hasTripData, hasTripValues, tripPayload, tripValuesOf, withRouteEstimate,
  type TripEntry, type TripValues,
} from '../TripSection'

// Hoja de un trabajo por pago: ver su detalle, editarlo, duplicarlo o agregar
// uno nuevo. En el teléfono sube desde abajo; en pantallas grandes es un panel.

/** Parte del formulario que se abre al tocar una tarjeta del trabajo */
export type EditFocus = 'company' | 'passenger' | 'client' | 'when' | 'pay' | 'extras' | 'cobro' | 'details' | 'notes' | 'trip'

export type SheetMode =
  /** El trabajo; `back` = la vista de la que se vino (el cobro) */
  | { kind: 'view'; job: PaymentJob; back?: SheetMode }
  /** Solo el cobro del trabajo, con sus gastos (se abre desde Cobros) */
  | { kind: 'collect'; job: PaymentJob }
  /** `back` = a dónde vuelve la flecha (por defecto, el trabajo) */
  | { kind: 'edit'; job: PaymentJob; focus?: EditFocus; back?: SheetMode }
  | { kind: 'create'; prefill?: Partial<JobDraft> }
  /** Pasar a Por Hora (uno o varios); `back` = el trabajo que se estaba viendo */
  | { kind: 'move'; jobs: PaymentJob[]; back?: PaymentJob }

interface PaymentJobSheetProps {
  readonly mode: SheetMode
  /** Compañías del modo por pago (null mientras cargan) */
  readonly companies: PayCompany[] | null
  /** Compañía que se propone al agregar un trabajo */
  readonly defaultCompanyId?: string | null
  /** Abierto encima de la revisión del reporte de pago: se vuelve a ella al cerrarlo */
  readonly fromReport?: boolean
  readonly onClose: () => void
  /** Se guardó, borró o cambió de estado un trabajo */
  readonly onChanged: (message: string) => void
}

export interface JobDraft {
  companyId: string
  /** El pago lo pone la compañía (paga por día) */
  autoPay: boolean
  date: string
  start: string
  end: string
  amount: string
  tip: string
  /** Gastos del viaje que te devuelven (en las de % del viaje van en la tarifa) */
  tolls: string
  parking: string
  misc: string
  client: string
  jobNumber: string
  vehicle: string
  paymentMethod: PaymentMethod | ''
  paymentStatus: PaymentStatus
  notes: string
  /** Ruta del viaje (A → B, millas, minutos) */
  trip: TripValues
  /** Tarifa y datos del viaje de un trabajo que se edita (compañías de % del viaje) */
  fare: FareEditDraft | null
}

/** Lo de la tarifa que se edita junto con el trabajo (tolls, parking y misceláneos van aparte) */
export interface FareEditDraft {
  lines: ChargeDraft[]
  byDriver: boolean
  passenger: string
  account: string
  requirements: string
  billing: string
  serviceType: string
  collect: boolean | null
  /** Ya tenía tarifa: no se puede dejar sin ella */
  had: boolean
}

function fareDraftOf(fare: JobFareInfo | null | undefined): FareEditDraft {
  const lines = withoutFareExtras(fare?.charges ?? [])
  return {
    lines: chargeDraftsOf(lines),
    byDriver: fare?.byDriver ?? false,
    passenger: fare?.passenger ?? '',
    account: fare?.account ?? '',
    requirements: fare?.requirements ?? '',
    billing: fare?.billing ?? '',
    serviceType: fare?.serviceType ?? '',
    collect: fare?.collect ?? null,
    had: lines.length > 0,
  }
}

const EMPTY_TRIP: TripValues = { from: '', to: '', miles: '', minutes: '', roundTrip: false }

const LAST_METHOD_KEY = 'meditron_last_payment_method'
const inputClass = 'mt-1 w-full rounded-lg border border-ink/[0.16] bg-white px-3 py-2.5 text-ink placeholder:text-ink-4 focus:border-brand focus:outline-none'
const labelClass = 'block text-[12px] font-semibold text-ink'

function hhmm(iso: string | Date): string {
  const { hour, minute } = getFloridaDateComponents(new Date(iso))
  return `${String(hour % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

const moneyText = (value: number) => (value > 0 ? String(value) : '')

/** Compañía que paga un % del viaje: el pago sale de la tarifa */
const isFareShare = (company: Pick<PayCompany, 'payType'> | null | undefined) => company?.payType === 'fare_share'

function draftFromJob(job: PaymentJob): JobDraft {
  const extras = tripExpensesOf(job)
  return {
    companyId: job.companyId ?? '',
    autoPay: job.autoPay,
    date: job.date,
    start: hhmm(job.startTime),
    end: hhmm(job.endTime),
    amount: String(job.amount),
    tip: job.tip ? String(job.tip) : '',
    tolls: moneyText(extras.tolls),
    parking: moneyText(extras.parking),
    misc: moneyText(extras.misc),
    client: job.client ?? '',
    jobNumber: job.jobNumber ?? '',
    vehicle: job.vehicle ?? '',
    paymentMethod: job.paymentMethod ?? '',
    paymentStatus: job.paymentStatus,
    notes: job.notes ?? '',
    trip: tripValuesOf(job),
    fare: fareDraftOf(job.fare),
  }
}

/** Lo que propone una compañía al elegirla: su pago, si paga después y cómo */
function companyDefaults(company: PayCompany | null, lastMethod: PaymentMethod | ''): Partial<JobDraft> {
  if (!company) return { companyId: '', autoPay: false }
  const suggested = suggestedAmount(company)
  return {
    companyId: company.id,
    autoPay: paysPerDay(company),
    amount: suggested && !paysPerDay(company) ? String(suggested) : '',
    // Nace por cobrar: queda cobrado solo con la foto del reporte de pago
    paymentStatus: 'pending',
    paymentMethod: company.paymentMethod ?? lastMethod,
  }
}

function lastUsedMethod(): PaymentMethod | '' {
  try {
    return (localStorage.getItem(LAST_METHOD_KEY) as PaymentMethod | null) ?? ''
  } catch {
    return ''
  }
}

function emptyDraft(company: PayCompany | null): JobDraft {
  // Por defecto: un trabajo de una hora que acaba de terminar (redondeado a 5 min)
  const end = new Date(Math.floor(Date.now() / (5 * 60000)) * 5 * 60000)
  const start = new Date(end.getTime() - 3600 * 1000)
  const lastMethod = lastUsedMethod()
  return {
    companyId: '', autoPay: false,
    date: getFloridaDateString(), start: hhmm(start), end: hhmm(end), amount: '', tip: '', tolls: '', parking: '', misc: '', client: '',
    jobNumber: '', vehicle: '', paymentMethod: lastMethod, paymentStatus: 'pending', notes: '', trip: EMPTY_TRIP, fare: null,
    ...companyDefaults(company, lastMethod),
  }
}

function toNumber(value: string): number {
  const n = Number.parseFloat(value)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function useClientSuggestions(): string[] {
  const [clients, setClients] = useState<string[]>([])
  useEffect(() => {
    fetch('/api/payment/clients')
      .then(res => res.json())
      .then(json => { if (json.success) setClients(json.data) })
      .catch(() => undefined)
  }, [])
  return clients
}

/**
 * Los pasajeros de la compañía del trabajo, solo los suyos (sus próximos
 * primero), para escribir el nombre igual que en el próximo
 */
function usePassengerSuggestions(companyId: string | null): string[] {
  const [names, setNames] = useState<{ companyId: string; list: string[] } | null>(null)
  useEffect(() => {
    if (!companyId) return
    let alive = true
    fetch(`/api/payment/clients?companyId=${encodeURIComponent(companyId)}`)
      .then(res => res.json())
      .then(json => { if (alive && json.success) setNames({ companyId, list: json.data }) })
      .catch(() => undefined)
    return () => { alive = false }
  }, [companyId])
  // Si se cambia la compañía no quedan los nombres de la otra
  return names?.companyId === companyId ? names.list : []
}

// ── Detalle ───────────────────────────────────────────────────────────────────

interface DetailRowProps {
  readonly icon: React.ReactNode
  readonly label: string
  readonly value: React.ReactNode
  /** Tocar la fila abre su edición */
  readonly onEdit?: () => void
}

/** El mismo nombre, sin fijarse en mayúsculas ni espacios de más */
const sameName = (a: string, b: string) => a.replaceAll(/\s+/g, ' ').trim().toLowerCase() === b.replaceAll(/\s+/g, ' ').trim().toLowerCase()

/** La descripción es el mismo nombre del pasajero (así quedan los trabajos que salen de Próximos) */
const followsPassenger = (d: Pick<JobDraft, 'client' | 'fare'>) => d.client.trim() !== '' && sameName(d.client, d.fare?.passenger ?? '')

/**
 * Quién es el cliente, en su fila del trabajo: el pasajero en las compañías de %
 * del viaje y, sin compañía, el cliente. Con ese nombre (si es solo una
 * inicial, con la recogida o el destino), o con la misma casa aunque el nombre
 * sea otro, la app reconoce al cliente cuando lo repites (las estrellas)
 */
function nameRowOf(job: PaymentJob, fareShare: boolean): { label: string; value: string; focus: EditFocus } | null {
  if (fareShare) return { label: 'Pasajero', value: job.fare?.passenger?.trim() ?? '', focus: 'passenger' }
  if (!job.company) return { label: 'Cliente', value: job.client?.trim() ?? '', focus: 'client' }
  return null
}

function DetailRow({ icon, label, value, onEdit }: DetailRowProps) {
  return (
    <TapToEdit onEdit={onEdit} label={`Editar ${label.toLowerCase()}`} className="flex items-start gap-3 py-2.5">
      <span className="mt-0.5 text-ink-3">{icon}</span>
      <span className="w-28 flex-shrink-0 text-[13px] text-ink-2">{label}</span>
      <span className="min-w-0 flex-1 text-[14px] text-ink break-words">{value}</span>
      {onEdit && <EditHint className="mt-1" />}
    </TapToEdit>
  )
}

interface JobDetailProps {
  readonly job: PaymentJob
  readonly busy: string | null
  /** La compañía del trabajo registra la ruta del viaje */
  readonly tracksTrip: boolean
  /** Abre el formulario; con `focus`, en la parte que se tocó */
  readonly onEdit: (focus?: EditFocus) => void
  readonly onDuplicate: () => void
  readonly onDelete: () => void
  readonly onMove: () => void
  /** Se subió o borró una captura o se calcularon las millas */
  readonly onTripChanged: (message: string) => void
  /** Se envió por correo (refresca el trabajo para que diga "Enviado") */
  readonly onEmailed: () => void
  /** Compañía que paga un % del viaje (muestra la tarifa y el pago) */
  readonly fareCompany?: PayCompany
  /** Se abrió desde la revisión del reporte de pago */
  readonly fromReport: boolean
  /** Se guardó la tarifa del viaje */
  readonly onFareChanged: (message: string) => void
  /** Se anotó la propina, tolls o demás, o se cerró / reabrió el trabajo */
  readonly onQuickSaved: (job: PaymentJob, message: string) => void
}

function JobDetail({ job, busy, tracksTrip, onEdit, onDuplicate, onDelete, onMove, onTripChanged, onEmailed, fareCompany, fromReport, onFareChanged, onQuickSaved }: JobDetailProps) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [trip, setTrip] = useState(() => tripValuesOf(job))
  const profile = useProfile()
  const drives = !profile || offersDrivingTools(profile.workType)
  // Con propina el interruptor decide si se suma (sin ella: solo el pago)
  const { withTips, noun } = useTipsSwitch()
  const hasTip = job.tip > 0
  const withoutTip = hasTip && !withTips
  const earned = withoutTip ? jobPay(job) : jobEarned(job)
  const rate = ratePerHour(earned, job.duration)
  // Sigue sin salida: las horas todavía no se saben
  const running = isEndPending(job)
  const covered = isCoveredByDayPay(job)
  // En las de % del viaje la propina ya viene en la tarifa: la cash es aparte
  const tipLabel = job.company?.payType === 'fare_share' ? 'Propina cash' : 'Propina'
  // La gasolina del trabajo y lo que queda; se vuelve a pedir si cambia el pago
  // (trae lo que pagan para gasolina) o la propina, o al cerrarlo (en curso no se calcula)
  const fuel = useJobFuel('payment', job.id, `${jobPay(job)}-${job.tip}${job.closedAt ? '' : '-open'}`)
  // Se ve "Te queda después de gasolina" en la tarjeta de la gasolina
  const fuelShown = !covered && fuel?.usesVehicle === true && fuel.fuel !== null
  // % del viaje: el Flat Rate del trabajo (de él sale el pago)
  const flatLines = (job.fare?.charges ?? []).filter(c => isBaseCharge(c.label))
  // La ruta y la captura del GPS: abiertas si la compañía registra la ruta o el
  // trabajo ya tiene algo; si no, plegadas pero siempre a mano para quien maneja
  const tripSaved = tracksTrip || hasTripData(job)
  const [tripOpen, setTripOpen] = useState(false)
  // Quién es el cliente (arriba de todo) y la descripción, si dice otra cosa
  const name = nameRowOf(job, Boolean(fareCompany))
  const description = job.client && !(name && sameName(job.client, name.value)) ? job.client : null
  // Sin recogida ni destino la app no lo reconoce cuando repite
  const placed = Boolean(job.tripFrom?.trim() || job.tripTo?.trim())
  // Se cerró con la hoja abierta: «¿Cómo fue el pasajero?» se ilumina y se pone a la vista
  const [openedClosed] = useState(() => job.closedAt !== null)
  const justClosed = !openedClosed && job.closedAt !== null

  return (
    <div className="space-y-5">
      {/* Total: al tocarlo se edita el pago */}
      <div className="rounded-xl bg-ink/[0.04] p-4">
        <TapToEdit onEdit={() => onEdit('pay')} label="Editar el pago" className="block rounded-lg">
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">
                {withoutTip ? 'Ganado sin propina' : 'Total ganado'} <EditHint />
              </div>
              <div className="mt-1 text-[32px] font-bold leading-none tabular-nums text-emerald-600">{formatCurrency(earned)}</div>
              {/* Abajo está lo que queda: aquí es antes de la gasolina */}
              {fuelShown && <div className="mt-1 text-[12px] font-medium text-ink-2">Antes de gasolina</div>}
            </div>
            <div className="text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">Por hora</div>
              <div className="mt-1 text-[20px] font-bold leading-none tabular-nums text-ink">{covered || running ? '—' : formatCurrency(rate)}</div>
            </div>
          </div>
          {covered && (
            <p className="mt-3 text-[12px] text-ink-2">El pago de este día con {job.company?.name ?? 'la compañía'} está en otro registro. Este suma horas, no dinero.</p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-ink-2 tabular-nums">
            <span>{job.autoPay ? 'Pago del día' : 'Pago'} {formatCurrency(jobPay(job))}</span>
            {/* Con la clave, festeja de nuevo cada vez que cambia la propina */}
            <TipBadge key={job.tip} tip={job.tip} label={tipLabel} />
            <span>· {running ? 'en curso' : formatHM(job.duration)}</span>
          </div>
        </TapToEdit>
        {hasTip && (
          <div className="mt-3">
            <TipsToggle withTips={withTips} noun={noun} />
          </div>
        )}
      </div>

      {/* El pago, la gasolina (con lo que la compañía paga para ella) y lo que queda */}
      <JobFuelView data={fuel} showLeft={!covered} />

      {/* En curso / terminado, y lo que se anota al terminar el viaje */}
      <JobQuickCard job={job} tipLabel={tipLabel} extras={tripExpensesOf(job)} onSaved={onQuickSaved} />

      {/* El rating del pasajero: lo que dijeron los choferes y, ya cerrado, cómo fue.
          Se vuelve a leer si cambia su nombre o si se cierra o reabre */}
      <PassengerRatingCard
        key={`${job.id}:${name?.value ?? ''}:${job.closedAt ? 'closed' : 'open'}`}
        kind="payment"
        id={job.id}
        closed={job.closedAt !== null}
        highlight={justClosed}
        hideUnnamed={!name}
      />

      {/* Cliente que repites: sus viajes en esta compañía (este también) y sus propinas */}
      {(job.clientTrips ?? 0) >= 2 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <RepeatClientLine target={{ kind: 'job', id: job.id }} trips={job.clientTrips} tips={job.clientTips} tipTotal={job.clientTipTotal} />
        </div>
      )}

      {/* Datos: cada fila abre su parte del formulario */}
      <div className="divide-y divide-ink/[0.08] rounded-xl border border-ink/[0.09] px-4">
        {name && (
          <DetailRow
            icon={<User className="h-4 w-4" />}
            label={name.label}
            onEdit={() => onEdit(name.focus)}
            value={name.value ? (
              <span data-client-name>
                <span className="font-semibold">{name.value}</span>
                {!placed && <span className="mt-0.5 block text-[12px] leading-snug text-amber-700">Agrega la recogida o el destino para reconocerlo cuando repita</span>}
              </span>
            ) : <span className="text-ink-3">Toca para agregarlo</span>}
          />
        )}
        {job.company && (
          <DetailRow
            icon={<Building2 className="h-4 w-4" />}
            label="Compañía"
            onEdit={() => onEdit('company')}
            value={(
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: shownColor(job.company.color) }} />
                <span className="font-semibold">{job.company.name}</span>
                {job.autoPay && <span className="text-[12px] text-ink-2">· paga por día</span>}
              </span>
            )}
          />
        )}
        {fareCompany && (
          <DetailRow
            icon={<Receipt className="h-4 w-4" />}
            label="Flat Rate"
            onEdit={() => onEdit('pay')}
            value={flatLines.length > 0
              ? <span className="font-semibold tabular-nums">{formatCurrency(sumAmounts(flatLines))}</span>
              : <span className="text-ink-3">Toca para agregarlo</span>}
          />
        )}
        <DetailRow icon={<CalendarDays className="h-4 w-4" />} label="Fecha" value={formatKeyLong(job.date)} onEdit={() => onEdit('when')} />
        <DetailRow icon={<Clock className="h-4 w-4" />} label="Horario" value={jobHoursLabel(job)} onEdit={() => onEdit('when')} />
        {description && <DetailRow icon={<Tag className="h-4 w-4" />} label="Descripción" value={description} onEdit={() => onEdit('client')} />}
        {job.jobNumber && <DetailRow icon={<Hash className="h-4 w-4" />} label="Trabajo #" value={<span className="font-mono font-semibold">{job.jobNumber}</span>} onEdit={() => onEdit('details')} />}
        {/* Quien maneja lo elige aquí mismo; los demás solo lo ven si lo anotaron */}
        {drives ? <VehicleRow job={job} onSaved={onQuickSaved} /> : job.vehicle && <DetailRow icon={<Bus className="h-4 w-4" />} label="Vehículo" value={vehicleLabel(job.vehicle)} onEdit={() => onEdit('details')} />}
        {job.paymentMethod && (
          <DetailRow
            icon={<Wallet className="h-4 w-4" />}
            label="Método"
            onEdit={() => onEdit('cobro')}
            value={<span className="inline-flex items-center gap-1.5">{METHOD_ICONS[job.paymentMethod]}{methodLabel(job.paymentMethod)}</span>}
          />
        )}
        <DetailRow
          icon={<NotebookPen className="h-4 w-4" />}
          label="Notas"
          onEdit={() => onEdit('notes')}
          value={job.notes
            ? <span className="whitespace-pre-wrap">{job.notes}</span>
            : <span className="text-ink-3">Toca para agregar una nota</span>}
        />
      </div>

      {/* Tarifa del viaje y lo que pagaron (compañías de % del viaje) */}
      {fareCompany && <FareSection job={job} company={fareCompany} fromReport={fromReport} onChanged={onFareChanged} />}

      {/* Ruta del viaje, como el recibo de Uber (y dónde agregarla y subir la captura del GPS) */}
      {(tripSaved || drives) && (
        <TripSection
          kind="payment"
          entry={job}
          editing={false}
          values={trip}
          onChange={setTrip}
          onRefresh={onTripChanged}
          fold={tripSaved ? undefined : { open: tripOpen, toggle: () => setTripOpen(open => !open) }}
          onEdit={() => onEdit('trip')}
        />
      )}

      {/* Acciones */}
      {confirmDelete ? (
        <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
          <p className="text-[13px] text-red-800">¿Eliminar este trabajo de {formatCurrency(earned)}? No se puede deshacer.</p>
          <div className="flex gap-2">
            <button type="button" onClick={onDelete} disabled={busy !== null} className="flex-1 rounded-lg bg-red-600 py-2.5 text-[14px] font-semibold text-white hover:bg-red-700 disabled:opacity-60">
              {busy === 'delete' ? 'Eliminando…' : 'Sí, eliminar'}
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className="rounded-lg px-4 py-2.5 text-[14px] font-semibold text-ink-2 hover:bg-white">
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          <button type="button" onClick={() => onEdit()} className="flex flex-col items-center gap-1 rounded-xl bg-brand py-3 text-[13px] font-semibold text-white hover:bg-brand-dark touch-manipulation">
            <Pencil className="h-4 w-4" /> Editar
          </button>
          <button type="button" onClick={onDuplicate} className="flex flex-col items-center gap-1 rounded-xl border border-ink/[0.16] py-3 text-[13px] font-semibold text-ink hover:bg-ink/[0.05] touch-manipulation">
            <Copy className="h-4 w-4" /> Duplicar
          </button>
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex flex-col items-center gap-1 rounded-xl border border-ink/[0.16] py-3 text-[13px] font-semibold text-red-600 hover:bg-red-50 touch-manipulation">
            <Trash2 className="h-4 w-4" /> Eliminar
          </button>
        </div>
      )}

      {/* A la oficina, con toda la información y las capturas */}
      <SendJobsButton kind="payment" jobId={job.id} emailedAt={job.emailedAt} emailedTo={job.emailedTo} onSent={onEmailed} />

      {/* Trabajos de Por Hora que quedaron guardados aquí */}
      <button
        type="button"
        onClick={onMove}
        className="flex w-full items-center gap-3 rounded-xl border border-dashed border-ink/[0.2] px-4 py-3 text-left hover:bg-ink/[0.03] touch-manipulation"
      >
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-ink/[0.06] text-ink">
          <ArrowRightLeft className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold text-ink">Pasar a Por Hora</span>
          <span className="block text-[12px] text-ink-2">¿Era de una compañía por hora? Muévelo allá.</span>
        </span>
        <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-3" />
      </button>
    </div>
  )
}

// ── Formulario ────────────────────────────────────────────────────────────────

interface JobFormProps {
  readonly initial: JobDraft
  readonly companies: PayCompany[] | null
  /** Trabajo que se edita (para no contarlo al ver si el día ya tiene pago) */
  readonly jobId?: string
  readonly busy: boolean
  readonly error: string | null
  readonly submitLabel: string
  readonly onSubmit: (draft: JobDraft) => void
  /** El trabajo que se edita (sus capturas del GPS); id '' al agregar uno nuevo */
  readonly tripEntry: TripEntry
  /** Se subió o borró una captura */
  readonly onTripChanged: (message: string) => void
  /** Tarifa del trabajo que se edita (compañías de % del viaje) */
  readonly fare?: JobFareInfo | null
  /** Parte del formulario que se muestra (y su primer campo de texto) al abrirlo */
  readonly focus?: EditFocus
  /** Editar sin botón Guardar: lo cambiado lo guarda la hoja al salir */
  readonly autoSave?: {
    readonly exitRef: RefObject<ExitState<JobDraft> | null>
    readonly saving: boolean
    readonly problem: string | null
    readonly onDiscard: () => void
    readonly onKeepEditing: () => void
  }
}

/** El trabajo como se compara para el aviso: el pasajero aparte de la tarifa */
type JobChangeShape = JobDraft & { readonly passenger: string }

/** Partes del trabajo, como se nombran en el aviso de lo que se guardó */
const JOB_CHANGE_FIELDS: readonly ChangeField<JobChangeShape>[] = [
  ['companyId', 'compañía'],
  ['passenger', 'pasajero'],
  ['date', 'fecha'],
  [['start', 'end'], 'horario'],
  [['amount', 'autoPay'], 'pago'],
  ['fare', 'tarifa'],
  ['tip', 'propina'],
  ['tolls', 'tolls'],
  ['parking', 'parking'],
  ['misc', 'misceláneos'],
  ['paymentStatus', 'cobro'],
  ['paymentMethod', 'método de pago'],
  ['client', 'descripción'],
  ['jobNumber', 'número de trabajo'],
  ['vehicle', 'vehículo'],
  ['trip', 'ruta'],
  ['notes', 'notas'],
]

/**
 * Lo que cambió, como lo dice el aviso. La descripción que solo siguió al
 * pasajero (era su mismo nombre) no se nombra aparte; sin compañía es «cliente»
 */
function jobChanges(initial: JobDraft, draft: JobDraft, hasCompany: boolean): string[] {
  const shape = (d: JobDraft, client: string): JobChangeShape => ({
    ...d,
    client,
    passenger: d.fare?.passenger ?? '',
    fare: d.fare ? { ...d.fare, passenger: '' } : null,
  })
  const mirrored = followsPassenger(initial) && sameName(draft.client, draft.fare?.passenger ?? '')
  const fields = hasCompany ? JOB_CHANGE_FIELDS : JOB_CHANGE_FIELDS.map(([keys, label]): ChangeField<JobChangeShape> => [keys, keys === 'client' ? 'cliente' : label])
  return changedParts(shape(initial, initial.client), shape(draft, mirrored ? initial.client : draft.client), fields)
}

/**
 * Lleva a la vista la parte marcada con `data-edit` y pone el cursor en su
 * Flat Rate, su primer monto o, si no tiene, su primer campo de texto
 */
function useEditFocus(focus: EditFocus | undefined) {
  const bodyRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const target = focus ? bodyRef.current?.querySelector<HTMLElement>(`[data-edit~="${focus}"]`) : null
    if (!target) return
    target.scrollIntoView({ block: 'center' })
    // La fecha y las horas abren su selector: solo se llevan a la vista
    if (focus === 'when') return
    const field = target.querySelector<HTMLElement>('input[data-base]')
      ?? target.querySelector<HTMLElement>('input[type="number"]')
      ?? target.querySelector<HTMLElement>('input:not([type]), input[type="text"], textarea')
    field?.focus({ preventScroll: true })
  }, [focus])
  return bodyRef
}

const extraValuesOf = (draft: Pick<JobDraft, JobExtraKey>): Record<JobExtraKey, number> => ({
  tolls: toNumber(draft.tolls), parking: toNumber(draft.parking), misc: toNumber(draft.misc),
})

const refundTotal = (refunds: Readonly<Record<JobExtraKey, number>>): number => round2(refunds.tolls + refunds.parking + refunds.misc)

/** Tolls, parking y misceláneos: se abren solo si se necesitan */
function ExtrasFields({ draft, onChange }: { readonly draft: Pick<JobDraft, JobExtraKey>; readonly onChange: (patch: Partial<JobDraft>) => void }) {
  const [open, setOpen] = useState(() => JOB_EXTRAS.some(e => draft[e.key] !== ''))
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 rounded-full bg-ink/[0.06] px-3 py-1.5 text-[12px] font-semibold text-ink hover:bg-ink/[0.12] touch-manipulation">
        <Plus className="h-3.5 w-3.5" /> Tolls, parking o misceláneos
      </button>
    )
  }
  return (
    <div>
      <div className={labelClass}>
        <Receipt className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-ink-3" />
        Gastos del viaje <span className="font-normal text-ink-3">(te los devuelven)</span>
      </div>
      <div className="mt-1 grid grid-cols-3 gap-2">
        {JOB_EXTRAS.map(e => (
          <label key={e.key} className="block min-w-0 text-[11px] font-medium text-ink-2">
            <span className="block truncate">{e.label}</span>
            <div className="relative">
              <span className="pointer-events-none absolute left-2.5 top-1/2 mt-0.5 -translate-y-1/2 text-ink-3">$</span>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                value={draft[e.key]}
                onChange={ev => onChange({ [e.key]: ev.target.value })}
                placeholder="0.00"
                className={`${inputClass} pl-6 tabular-nums`}
                style={{ fontSize: '16px' }}
              />
            </div>
          </label>
        ))}
      </div>
    </div>
  )
}

interface JobCompanyFieldProps {
  /** Las que se pueden elegir (las archivadas solo si es la del trabajo) */
  readonly choices: readonly PayCompany[]
  /** La del trabajo al abrir la edición (null: sin compañía) */
  readonly saved: PayCompany | null
  /** La que tiene ahora la edición */
  readonly company: PayCompany | null
  readonly onPick: (company: PayCompany) => void
  readonly onUndo: () => void
}

/**
 * Al editar un trabajo: solo su compañía. Pasarlo a otra va a propósito
 * («Cambiar», elegirla y salir), con el aviso de a cuál pasa y «Deshacer».
 */
function JobCompanyField({ choices, saved, company, onPick, onUndo }: JobCompanyFieldProps) {
  const [choosing, setChoosing] = useState(false)
  // Sale al abrir la edición, justo donde estaba el dedo: un toque doble (o uno
  // de más) sobre lo que se tocó no abre la lista de compañías
  const shownAt = useRef(0)
  useEffect(() => { shownAt.current = Date.now() }, [])
  const startChoosing = () => {
    if (Date.now() - shownAt.current < 1000) return
    setChoosing(true)
  }
  const others = choices.filter(c => c.id !== company?.id && (!c.archived || c.id === saved?.id))
  const moved = (company?.id ?? null) !== (saved?.id ?? null)
  return (
    <section data-edit="company">
      <div className={labelClass}>Compañía</div>
      <div className="mt-1.5 flex items-center gap-2.5 rounded-lg border border-ink/[0.12] bg-white px-3 py-2.5">
        {company && <span aria-hidden className="h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(company.color) }} />}
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">{company?.name ?? 'Sin compañía'}</span>
        {others.length > 0 && !choosing && !moved && (
          <button type="button" onClick={startChoosing} className="flex-shrink-0 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-ink-2 hover:bg-ink/[0.06] touch-manipulation">
            {company ? 'Cambiar' : 'Elegir'}
          </button>
        )}
      </div>
      {company && <p className="mt-1.5 text-[11px] text-ink-2">{describePay(company)} · {company.paysLater ? 'paga después' : 'paga al terminar'}</p>}
      {moved && company && (
        <div role="status" className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] leading-snug text-amber-900">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span className="min-w-0 flex-1">
            {saved ? <>Al salir, este trabajo pasa de <b>{saved.name}</b> a <b>{company.name}</b></> : <>Al salir, este trabajo queda en <b>{company.name}</b></>} y se paga con lo acordado con {company.name}.
          </span>
          <button type="button" onClick={onUndo} className="flex-shrink-0 font-semibold underline touch-manipulation">Deshacer</button>
        </div>
      )}
      {choosing && (
        <div className="mt-2 rounded-lg border border-ink/[0.12] bg-ink/[0.02] p-2.5">
          <p className="text-[12px] leading-snug text-ink-2">¿Este trabajo es de otra compañía? Elige a cuál pasa: se paga con lo acordado con ella.</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {others.map(option => (
              <button
                key={option.id}
                type="button"
                onClick={() => { setChoosing(false); onPick(option) }}
                className="flex min-w-0 items-center gap-2 rounded-lg border border-ink/[0.14] bg-white px-2.5 py-2 text-left text-[13px] font-semibold text-ink hover:bg-ink/[0.04] touch-manipulation"
              >
                <span aria-hidden className="h-2.5 w-2.5 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(option.color) }} />
                <span className="min-w-0 truncate">{option.name}</span>
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setChoosing(false)} className="mt-2 w-full rounded-lg py-2 text-[13px] font-semibold text-ink-2 hover:bg-ink/[0.06] touch-manipulation">
            Cancelar
          </button>
        </div>
      )}
    </section>
  )
}

function JobForm({ initial, companies, jobId, busy, error, submitLabel, onSubmit, tripEntry, onTripChanged, fare = null, focus, autoSave }: JobFormProps) {
  const [draft, setDraft] = useState(initial)
  const bodyRef = useEditFocus(focus)
  const clients = useClientSuggestions()
  const vehicleTypes = useVehicleTypes()
  const set = (patch: Partial<JobDraft>) => setDraft(d => ({ ...d, ...patch }))
  const setTrip = (update: TripValues | ((current: TripValues) => TripValues)) => {
    setDraft(d => ({ ...d, trip: typeof update === 'function' ? update(d.trip) : update }))
  }

  // Las archivadas solo aparecen si este trabajo ya es de una de ellas
  const choices = (companies ?? []).filter(c => !c.archived || c.id === initial.companyId)
  const company = choices.find(c => c.id === draft.companyId) ?? null
  const covered = useDayCovered(company, draft.date, jobId)
  // La ruta se pide si la compañía la registra o si el trabajo ya tenía algo
  // (con lo de antes: así no aparece ni desaparece mientras se escribe)
  const tripSaved = Boolean(company?.trackTrip) || hasTripValues(initial.trip) || hasTripData(tripEntry)
  // Si no, quien maneja igual la tiene al editar un trabajo: plegada (abierta si vino a agregarla)
  const profile = useProfile()
  const drives = !profile || offersDrivingTools(profile.workType)
  const showTrip = tripSaved || (drives && jobId !== undefined)
  const [tripOpen, setTripOpen] = useState(focus === 'trip')

  const times = floridaShiftToUTC(draft.date, draft.start, draft.end)
  const seconds = times ? Math.round((times.end.getTime() - times.start.getTime()) / 1000) : 0
  const extras = extraValuesOf(draft)
  const extrasTotal = round2(extras.tolls + extras.parking + extras.misc)
  // % del viaje: el pago sale de la tarifa (los gastos son líneas de ella), como
  // lo calcula el servidor; si ya pagaron según el reporte no cambia
  const fareSettings = isFareShare(company) ? company?.fare ?? null : null
  const jobFare = jobId ? fare : null
  const fareBefore = fareExtras(jobFare?.charges ?? [])
  const fareTouched = JOB_EXTRAS.some(e => extras[e.key] !== fareBefore[e.key])
  const paidByReport = jobFare?.paidTotal != null
  // Al editar un trabajo de % del viaje se edita también su tarifa y los datos del viaje
  const fareEdit = fareSettings !== null && jobId !== undefined
  const passengers = usePassengerSuggestions(fareEdit ? company?.id ?? null : null)
  const fareDraft = draft.fare ?? fareDraftOf(null)
  const setFare = (patch: Partial<FareEditDraft>) => setDraft(d => ({ ...d, fare: { ...(d.fare ?? fareDraftOf(null)), ...patch } }))
  const fareLines = fareEdit ? chargesOf(fareDraft.lines) : []
  const fareWritten = fareLines !== null && fareLines.length > 0
  let amount = plannedAmount(company, draft.autoPay, toNumber(draft.amount), covered)
  // Tolls, parking y misceláneos: te los devuelven, no son ganancia (en las de
  // % del viaje vienen dentro del pago de la tarifa)
  let refunded = extrasTotal
  if (fareSettings) {
    // La tarifa con que se calcula el pago; sin ella se queda el de antes
    let charges: FareCharge[] | null = null
    if (paidByReport) charges = null
    else if (fareEdit && fareLines && fareLines.length > 0) charges = withFareExtras(fareLines, extras)
    else if (!jobId || fareTouched) charges = withFareExtras(jobFare?.charges ?? [], extras)
    if (charges) {
      // Con el parking garantizado de la compañía, como lo guarda el servidor
      amount = applyPlan(charges, fareSettings.plan, fareSettings.parkingFloor).total
      refunded = refundTotal(fareRefunds(charges, null, fareSettings.plan, fareSettings.parkingFloor))
    } else {
      amount = toNumber(initial.amount)
      refunded = jobFare ? refundTotal(jobFare.refunds) : 0
    }
  }
  const pay = fareSettings ? Math.max(0, round2(amount - refunded)) : amount
  // Tarifa a medio escribir, o borrada en un trabajo que ya la tenía (o con datos del viaje)
  let fareBlocked: string | null = null
  if (fareEdit && fareLines === null) fareBlocked = 'Revisa la tarifa: cada línea con su nombre y su monto'
  else if (fareEdit && !fareWritten) {
    const detailsTyped = [fareDraft.passenger, fareDraft.account, fareDraft.requirements, fareDraft.billing, fareDraft.serviceType].some(v => v.trim()) || fareDraft.collect !== null
    if (fareDraft.had || detailsTyped) fareBlocked = 'Escribe el Flat Rate del viaje para guardar'
  }
  const tip = toNumber(draft.tip)
  const earned = round2(pay + tip)
  const crossesMidnight = Boolean(times) && draft.end <= draft.start
  const perDayAuto = draft.autoPay && paysPerDay(company)
  const payReady = fareSettings !== null || (perDayAuto ? covered !== null : amount > 0)
  const timesReady = Boolean(times) && seconds > 0
  const canSave = timesReady && payReady && fareBlocked === null && !busy
  let blocked: string | null = null
  if (!timesReady) blocked = 'Revisa la hora en que empezó y terminó'
  else if (fareBlocked) blocked = fareBlocked
  else if (!payReady) blocked = perDayAuto ? 'Buscando el pago del día…' : 'Escribe cuánto te pagaron para poder guardar'

  // Al editar: lo que cambió se guarda al salir
  const changes = autoSave ? jobChanges(initial, draft, Boolean(company)) : []
  usePublishExit(autoSave?.exitRef, { changes, blocked, draft })

  // Datos del viaje: recogida y destino son la ruta del trabajo; lo demás va en la tarifa
  const tripDetailsChange = (patch: Partial<Record<TripDetailKey, string>> & { collect?: boolean | null }) => {
    const { pickup, dropoff, passenger, account, requirements, billing, serviceType, collect } = patch
    if (pickup !== undefined || dropoff !== undefined) {
      setTrip(t => ({ ...t, ...(pickup === undefined ? {} : { from: pickup }), ...(dropoff === undefined ? {} : { to: dropoff }) }))
    }
    const fields = Object.entries({ passenger, account, requirements, billing, serviceType, collect }).filter(([, v]) => v !== undefined)
    if (fields.length > 0) setFare(Object.fromEntries(fields) as Partial<FareEditDraft>)
  }

  // El pasajero. La descripción que era su mismo nombre (la de Próximos) lo sigue
  const setPassenger = (passenger: string) => setDraft(d => ({
    ...d,
    fare: { ...(d.fare ?? fareDraftOf(null)), passenger },
    ...(followsPassenger(d) ? { client: passenger } : {}),
  }))
  // Con el nombre hace falta la recogida o el destino para reconocerlo cuando repita
  const placed = Boolean(draft.trip.from.trim() || draft.trip.to.trim())
  const goToTrip = () => {
    setTripOpen(true)
    requestAnimationFrame(() => {
      const section = bodyRef.current?.querySelector<HTMLElement>('[data-edit~="trip"]')
      section?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      section?.querySelector<HTMLInputElement>('#edit-trip-from')?.focus({ preventScroll: true })
    })
  }

  const pickCompany = (next: PayCompany | null) => {
    if (next?.id === company?.id) return
    // El monto escrito se respeta; el propuesto por la compañía anterior se cambia
    const previousSuggestion = suggestedAmount(company)
    const typed = draft.amount && Number(draft.amount) !== previousSuggestion
    const defaults = companyDefaults(next, draft.paymentMethod)
    setDraft(d => ({ ...d, ...defaults, amount: typed && !defaults.autoPay ? d.amount : defaults.amount ?? '' }))
  }

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={e => { e.preventDefault(); if (canSave && !autoSave) onSubmit(draft) }}
    >
      <div ref={bodyRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5">
      {/* Para quién: al editar, solo la del trabajo (cambiarla va a propósito) */}
      {jobId !== undefined && (choices.length > 0 || company) && (
        <JobCompanyField
          choices={choices}
          saved={choices.find(c => c.id === initial.companyId) ?? null}
          company={company}
          onPick={pickCompany}
          onUndo={() => setDraft(d => ({
            ...d,
            companyId: initial.companyId, autoPay: initial.autoPay, amount: initial.amount, paymentStatus: initial.paymentStatus, paymentMethod: initial.paymentMethod,
          }))}
        />
      )}
      {jobId === undefined && choices.length > 0 && (
        <section data-edit="company">
          <div className={labelClass}>Compañía</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Compañía">
            {choices.map(c => {
              const active = c.id === draft.companyId
              return (
                <button
                  key={c.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => { if (!active) pickCompany(c) }}
                  className={`inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation ${active ? 'bg-brand-gradient text-white' : 'bg-ink/[0.06] text-ink hover:bg-ink/[0.12]'}`}
                >
                  <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: shownColor(c.color) }} />
                  <span className="truncate">{c.name}</span>
                </button>
              )
            })}
            {/* Solo en trabajos de antes guardados sin compañía */}
            {!draft.companyId && (
              <span role="radio" aria-checked className="rounded-full bg-brand px-3 py-1.5 text-[12px] font-semibold text-white">
                Sin compañía
              </span>
            )}
          </div>
          {company && <p className="mt-1.5 text-[11px] text-ink-2">{describePay(company)} · {company.paysLater ? 'paga después' : 'paga al terminar'}</p>}
        </section>
      )}

      {/* Quién es: el pasajero (va en la tarifa). Con su nombre y la recogida o el
          destino la app reconoce al cliente cuando lo repites */}
      {fareEdit && (
        <section data-edit="passenger">
          <label className={labelClass}>
            Pasajero
            <input
              type="text"
              list="payment-passengers"
              value={fareDraft.passenger}
              maxLength={80}
              onChange={e => setPassenger(e.target.value)}
              placeholder="Nombre del pasajero"
              autoComplete="off"
              autoCapitalize="words"
              enterKeyHint="done"
              className={inputClass}
              style={{ fontSize: '16px' }}
            />
            <datalist id="payment-passengers">
              {passengers.map(name => <option key={name} value={name} />)}
            </datalist>
          </label>
          {fareDraft.passenger.trim() && !placed && (
            <p data-needs-place className="mt-1.5 text-[12px] leading-snug text-ink-2">
              <span>Para reconocerlo cuando repita, la app usa el nombre y la recogida o el destino.</span>
              {showTrip && (
                <>
                  {' '}
                  <button type="button" onClick={goToTrip} className="font-semibold text-brand underline underline-offset-2 touch-manipulation">Escribir la dirección</button>
                </>
              )}
            </p>
          )}
        </section>
      )}

      {/* Cuándo */}
      <section data-edit="when" className="space-y-3">
        <label className={labelClass}>
          Fecha
          <input type="date" value={draft.date} max={getFloridaDateString()} onChange={e => set({ date: e.target.value })} className={inputClass} style={{ fontSize: '16px' }} required />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <div className={labelClass}>
            Empezó
            <TimeField value={draft.start} onChange={start => set({ start })} title="¿A qué hora empezó?" accent={PAY_ACCENT} className={inputClass} />
          </div>
          <div className={labelClass}>
            Terminó
            <TimeField value={draft.end} onChange={end => set({ end })} title="¿A qué hora terminó?" accent={PAY_ACCENT} className={inputClass} />
          </div>
        </div>
        {crossesMidnight && <p className="text-[12px] text-ink-2">Terminó al día siguiente (cruzó la medianoche).</p>}
      </section>

      {/* % del viaje: la tarifa (el pago sale de ella) y quién manejó */}
      {fareEdit && fareSettings && (
        <section data-edit="pay" className="space-y-3">
          {fareSettings.role === 'owner' && fareSettings.hasDriver && (
            <div>
              <div className={labelClass}>¿Quién manejó este viaje?</div>
              <div className="mt-1.5">
                <Segmented
                  label="Quién manejó"
                  value={fareDraft.byDriver ? 'driver' : 'me'}
                  options={[{ value: 'me', label: 'Yo' }, { value: 'driver', label: 'Mi chofer' }]}
                  onChange={value => setFare({ byDriver: value === 'driver' })}
                />
              </div>
            </div>
          )}
          <div>
            <div className={labelClass}>
              Tarifa del viaje <span className="font-normal text-ink-3">(tolls, parking y misceláneos van abajo)</span>
            </div>
            <div className="mt-1">
              <ChargeLinesInput lines={fareDraft.lines} onChange={lines => setFare({ lines })} />
            </div>
          </div>
        </section>
      )}

      {/* Cuánto */}
      <section data-edit="pay" className="grid grid-cols-2 gap-3">
        {fareSettings ? (
          <div className={labelClass}>
            Pago
            <div className="mt-1 rounded-lg border border-ink/[0.12] bg-ink/[0.03] px-3 py-1.5">
              <div className="text-[18px] font-bold leading-tight tabular-nums text-ink">{formatCurrency(pay)}</div>
              <div className="truncate text-[11px] font-normal text-ink-2">
                {paidByReport ? 'Según el reporte de pago' : 'Sale de la tarifa del viaje'}
              </div>
            </div>
          </div>
        ) : (
          <PayAmountField
            company={company}
            autoPay={draft.autoPay}
            amount={draft.amount}
            covered={covered}
            onAutoChange={autoPay => set({ autoPay })}
            onAmountChange={value => set({ amount: value })}
            autoFocus={!initial.amount && !initial.autoPay}
          />
        )}
        <label className={labelClass}>
          {fareSettings ? 'Propina en cash' : 'Propina'} <span className="font-normal text-ink-3">(opcional)</span>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 mt-0.5 -translate-y-1/2 text-ink-3">$</span>
            <input type="number" inputMode="decimal" step="0.01" min="0" value={draft.tip} onChange={e => set({ tip: e.target.value })} placeholder="0.00" className={`${inputClass} pl-7 tabular-nums`} style={{ fontSize: '16px' }} />
          </div>
        </label>
      </section>

      <div data-edit="extras">
        <ExtrasFields draft={draft} onChange={set} />
      </div>

      {/* Vista previa en vivo: lo ganado es pago + propina */}
      <div>
        <div className="grid grid-cols-3 divide-x divide-ink/[0.08] rounded-xl bg-ink/[0.04] py-3 text-center">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">Ganado</div>
            <div className="mt-0.5 text-[17px] font-bold tabular-nums text-emerald-600">{formatCurrency(earned)}</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">Tiempo</div>
            <div className="mt-0.5 text-[17px] font-bold tabular-nums text-ink">{times && seconds > 0 ? formatHM(seconds) : '—'}</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-ink-3">Por hora</div>
            <div className="mt-0.5 text-[17px] font-bold tabular-nums text-ink">{seconds > 0 && earned > 0 ? formatCurrency(ratePerHour(earned, seconds)) : '—'}</div>
          </div>
        </div>
        {refunded > 0 && (
          <p className="mt-1.5 text-[11px] text-ink-2 tabular-nums">
            Tolls, parking y misceláneos ({formatCurrency(refunded)}) te los devuelven: no cuentan en lo ganado ni por hora.
          </p>
        )}
      </div>

      {/* Cobro */}
      <section data-edit="cobro" className="space-y-2">
        {/* Regla de seguridad: aquí no se cobra (solo con la foto del reporte de pago, en Cobros); uno ya cobrado puede volver a por cobrar */}
        {!(jobId && initial.paymentStatus === 'paid') ? (
          <>
            <div className={labelClass}>Cobro</div>
            <CollectWithPhoto />
          </>
        ) : (<>
        <div className={labelClass}>¿Ya te pagaron?</div>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-ink/[0.06] p-1" role="radiogroup">
          {([['paid', 'Sí, ya cobré'], ['pending', 'No, por cobrar']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={draft.paymentStatus === value}
              onClick={() => set({ paymentStatus: value })}
              className={`rounded-lg py-2.5 text-[13px] font-semibold transition-all touch-manipulation ${draft.paymentStatus === value ? (value === 'paid' ? 'bg-white text-emerald-700 shadow-sm' : 'bg-white text-amber-700 shadow-sm') : 'text-ink-2'}`}
            >
              {label}
            </button>
          ))}
        </div>
        </>)}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {PAYMENT_METHODS.map(m => {
            const active = draft.paymentMethod === m.value
            return (
              <button
                key={m.value}
                type="button"
                onClick={() => set({ paymentMethod: active ? '' : m.value })}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors touch-manipulation ${active ? 'bg-brand-gradient text-white' : 'bg-ink/[0.06] text-ink hover:bg-ink/[0.12]'}`}
              >
                {METHOD_ICONS[m.value]}
                {m.label}
              </button>
            )
          })}
        </div>
      </section>

      {/* Detalles */}
      <section data-edit="details" className="space-y-3">
        <label data-edit="client" className={labelClass}>
          {company ? 'Descripción' : 'Cliente o descripción'} <span className="font-normal text-ink-3">(opcional)</span>
          <input type="text" list="payment-clients" value={draft.client} maxLength={80} onChange={e => set({ client: e.target.value })} placeholder="Ej: Hotel Marriott, boda Pérez…" className={inputClass} style={{ fontSize: '16px' }} />
          <datalist id="payment-clients">
            {clients.map(c => <option key={c} value={c} />)}
          </datalist>
        </label>
        <label className={labelClass}>
          Trabajo # <span className="font-normal text-ink-3">(opcional)</span>
          <input type="text" value={draft.jobNumber} maxLength={30} onChange={e => set({ jobNumber: e.target.value })} placeholder="Ej: 237754" className={`${inputClass} font-mono`} style={{ fontSize: '16px' }} />
        </label>
        <div>
          <div className={labelClass}>Vehículo <span className="font-normal text-ink-3">(opcional)</span></div>
          <div className="mt-1 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {vehicleOptions(vehicleTypes, draft.vehicle).map(v => (
              <button
                key={v.value}
                type="button"
                onClick={() => set({ vehicle: draft.vehicle === v.value ? '' : v.value })}
                className={`rounded-lg py-2 text-[13px] font-medium transition-colors touch-manipulation ${draft.vehicle === v.value ? 'bg-brand-gradient text-white' : 'border border-ink/[0.16] text-ink hover:bg-ink/[0.05]'}`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
        <label data-edit="notes" className={labelClass}>
          Notas <span className="font-normal text-ink-3">(opcional)</span>
          <textarea value={draft.notes} maxLength={500} rows={2} onChange={e => set({ notes: e.target.value })} placeholder="Ej: pagan la propina aparte" className={`${inputClass} resize-none`} style={{ fontSize: '16px' }} />
        </label>
      </section>

      {/* Lo que trae la captura del viaje: cuenta, indicaciones… (el pasajero va arriba y la ruta, si se ve abajo, se edita allí) */}
      {fareEdit && (
        <TripDetailsFields
          value={{
            pickup: draft.trip.from, dropoff: draft.trip.to,
            passenger: fareDraft.passenger, account: fareDraft.account, requirements: fareDraft.requirements,
            billing: fareDraft.billing, serviceType: fareDraft.serviceType, collect: fareDraft.collect,
          }}
          hide={showTrip ? ['pickup', 'dropoff', 'passenger', 'vehicle'] : ['passenger', 'vehicle']}
          onChange={tripDetailsChange}
        />
      )}

      {/* Ruta del viaje: las millas y el tiempo se calculan solos */}
      {showTrip && (
        <div data-edit="trip">
          <TripSection
            kind="payment"
            entry={tripEntry}
            editing
            values={draft.trip}
            onChange={setTrip}
            onRefresh={onTripChanged}
            fold={tripSaved ? undefined : { open: tripOpen, toggle: () => setTripOpen(open => !open) }}
          />
        </div>
      )}

      {error && <div className="rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626]">{error}</div>}
      </div>

      {/* Siempre a la vista y por encima de la barra del teléfono */}
      <div className="border-t border-ink/[0.09] bg-white px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {autoSave ? (
          <AutoSaveBar
            changes={changes}
            saving={autoSave.saving}
            blocked={blocked}
            problem={autoSave.problem}
            onDiscard={autoSave.onDiscard}
            onKeepEditing={autoSave.onKeepEditing}
          />
        ) : (
          <>
            {blocked && !busy && <p className="mb-2 text-center text-[12px] text-ink-2">{blocked}</p>}
            <button
              type="submit"
              disabled={!canSave}
              className="flex w-full items-center justify-center gap-2 rounded-xl py-3.5 text-[15px] font-semibold text-white transition-opacity disabled:opacity-50 touch-manipulation active:scale-[0.99]"
              style={{ backgroundColor: PAY_ACCENT }}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {busy ? 'Guardando…' : submitLabel}
            </button>
          </>
        )}
      </div>
    </form>
  )
}

function draftToBody(draft: JobDraft, companies: PayCompany[] | null) {
  const company = companies?.find(c => c.id === draft.companyId) ?? null
  const autoPay = draft.autoPay && paysPerDay(company)
  return {
    companyId: company ? company.id : null,
    autoPay,
    date: draft.date,
    start: draft.start,
    end: draft.end,
    // % del viaje: el pago lo calcula el servidor con la tarifa
    ...(autoPay || isFareShare(company) ? {} : { amount: toNumber(draft.amount) }),
    tip: draft.tip.trim() ? toNumber(draft.tip) : null,
    ...extraValuesOf(draft),
    client: draft.client,
    jobNumber: draft.jobNumber,
    vehicle: draft.vehicle || null,
    paymentMethod: draft.paymentMethod || null,
    paymentStatus: draft.paymentStatus,
    notes: draft.notes,
    // El formulario siempre trae la ruta que tenía el trabajo, así que mandarla no borra nada
    ...tripPayload(draft.trip),
  }
}

/** Al editar un trabajo de % del viaje: su tarifa y los datos del viaje (si tiene tarifa escrita) */
function fareBodyOf(draft: JobDraft, companies: PayCompany[] | null) {
  const company = companies?.find(c => c.id === draft.companyId) ?? null
  const fare = draft.fare
  const charges = fare && isFareShare(company) ? chargesOf(fare.lines) : null
  if (!fare || !charges || charges.length === 0) return {}
  return {
    fare: {
      charges,
      byDriver: fare.byDriver,
      passenger: fare.passenger,
      account: fare.account,
      requirements: fare.requirements,
      billing: fare.billing,
      serviceType: fare.serviceType,
      collect: fare.collect,
    },
  }
}

// ── Hoja ──────────────────────────────────────────────────────────────────────

export function PaymentJobSheet({ mode: initialMode, companies, defaultCompanyId = null, fromReport = false, onClose, onChanged }: PaymentJobSheetProps) {
  const [mode, setMode] = useState<SheetMode>(initialMode)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Escape hace lo mismo que la X (al editar, vuelve guardando)
  const dismissRef = useRef<() => void>(onClose)
  // Se abre solo al tocar algo (nunca en el servidor), así que ya hay document
  useEffect(() => {
    if (fromReport) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dismissRef.current() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [fromReport])

  const request = async (url: string, method: string, body?: unknown) => {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = await res.json()
    if (!json.success) throw new Error(json.error || 'No se pudo guardar')
    return json.data as PaymentJob | undefined
  }

  // Recarga el trabajo abierto (tras subir una captura o calcular millas) y la lista
  const refreshJob = async (id: string, message: string) => {
    try {
      const job = await request(`/api/payment/jobs/${encodeURIComponent(id)}`, 'GET')
      if (job) setMode(m => ((m.kind === 'view' || m.kind === 'edit' || m.kind === 'collect') && m.job.id === id ? { ...m, job } : m))
    } catch { /* la lista se refresca igual */ }
    onChanged(message)
  }

  const tracksTrip = (job: PaymentJob) => Boolean(companies?.find(c => c.id === job.companyId)?.trackTrip)
  const fareCompanyOf = (job: PaymentJob) => companies?.find(c => c.id === job.companyId && c.payType === 'fare_share' && c.fare)

  // Hay recogida y destino pero faltan millas y tiempo: se calculan antes de guardar
  // (en uno ya guardado, pasando por sus paradas extra si vino de un correo)
  const readyDraft = async (formDraft: JobDraft, jobId?: string) => {
    const draft = { ...formDraft, trip: await withRouteEstimate(formDraft.trip, jobId ? { kind: 'payment', id: jobId } : undefined) }
    if (draft.paymentMethod) {
      try { localStorage.setItem(LAST_METHOD_KEY, draft.paymentMethod) } catch { /* sin almacenamiento */ }
    }
    return draft
  }
  const editBody = (draft: JobDraft) => {
    const { companyId, ...body } = draftToBody(draft, companies)
    // La compañía solo va si se cambió con «Cambiar»: así lo guardado sin querer no lo pasa a otra
    const moved = mode.kind === 'edit' && draft.companyId !== (mode.job.companyId ?? '')
    return { ...body, ...(moved ? { companyId, moveCompany: true } : {}), ...fareBodyOf(draft, companies) }
  }

  // Agregar uno nuevo: con su botón (cerrar no crea nada)
  const save = async (formDraft: JobDraft) => {
    setBusy('save')
    setError(null)
    try {
      const draft = await readyDraft(formDraft)
      await request('/api/payment/jobs', 'POST', draftToBody(draft, companies))
      onChanged(draft.paymentStatus === 'pending' ? 'Trabajo agregado como por cobrar' : 'Trabajo agregado')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión')
    } finally {
      setBusy(null)
    }
  }

  // Editar: sin botón Guardar; lo cambiado se guarda al volver o cerrar
  const editExit = useSaveOnExit<JobDraft, PaymentJob | undefined>({
    save: async (formDraft, changes) => {
      if (mode.kind !== 'edit') return undefined
      const updated = await request(`/api/payment/jobs/${mode.job.id}`, 'PATCH', editBody(await readyDraft(formDraft, mode.job.id)))
      onChanged(savedMessage(changes))
      return updated
    },
    onHide: draft => {
      if (mode.kind !== 'edit') return
      fetch(`/api/payment/jobs/${mode.job.id}`, {
        method: 'PATCH',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editBody(draft)),
      }).catch(() => { /* al volver se guarda otra vez */ })
    },
  })

  // Regla de seguridad: aquí solo se pasa a por cobrar; cobrado queda solo con la foto del reporte de pago
  const uncollect = async (job: PaymentJob) => {
    if (job.paymentStatus !== 'paid') return
    setBusy('status')
    try {
      const updated = await request(`/api/payment/jobs/${job.id}`, 'PATCH', { paymentStatus: 'pending' })
      onChanged('Marcado como por cobrar')
      if (updated) setMode({ kind: 'collect', job: updated })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión')
    } finally {
      setBusy(null)
    }
  }

  const remove = async (job: PaymentJob) => {
    setBusy('delete')
    try {
      await request(`/api/payment/jobs/${job.id}`, 'DELETE')
      onChanged('Trabajo eliminado')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de conexión')
      setBusy(null)
    }
  }

  let title = 'Agregar trabajo'
  let subtitle = 'Un trabajo que hiciste sin el cronómetro'
  if (mode.kind === 'view' || mode.kind === 'collect') {
    title = jobTitle(mode.job)
    subtitle = `${formatKeyLong(mode.job.date)} · ${jobHoursLabel(mode.job)}`
  } else if (mode.kind === 'edit') {
    title = 'Editar trabajo'
    subtitle = jobTitle(mode.job)
  } else if (mode.kind === 'move') {
    title = 'Pasar a Por Hora'
    subtitle = mode.jobs.length === 1 ? jobTitle(mode.jobs[0]) : `${mode.jobs.length} trabajos`
  } else if (mode.prefill) {
    title = 'Duplicar trabajo'
    subtitle = 'Revisa la fecha y las horas'
  }

  // La flecha vuelve a lo que se estaba viendo (el trabajo o su cobro)
  let back: SheetMode | null = null
  if (mode.kind === 'edit') back = mode.back ?? { kind: 'view', job: mode.job }
  else if (mode.kind === 'view') back = mode.back ?? null
  else if (mode.kind === 'move' && mode.back) back = { kind: 'view', job: mode.back }
  // Al volver se lleva el trabajo como está ahora (lo anotado en el viaje cambia lo que te deben)
  const goBack = (target: SheetMode, saved?: PaymentJob) => {
    const current = saved ?? (mode.kind === 'view' || mode.kind === 'edit' || mode.kind === 'collect' ? mode.job : null)
    if (current && (target.kind === 'view' || target.kind === 'edit' || target.kind === 'collect') && target.job.id === current.id) {
      setMode({ ...target, job: current })
    } else {
      setMode(target)
    }
  }

  // Al editar, la X, la flecha, tocar fuera y Escape vuelven a lo de antes guardando lo cambiado
  const leaveEdit = () => {
    if (mode.kind !== 'edit') return
    const target = mode.back ?? { kind: 'view', job: mode.job }
    void editExit.leave(saved => goBack(target, saved ?? undefined))
  }
  const discardEdit = () => {
    if (mode.kind !== 'edit') return
    const target = mode.back ?? { kind: 'view', job: mode.job }
    editExit.discard(() => goBack(target))
  }
  const dismiss = mode.kind === 'edit' ? leaveEdit : onClose
  useEffect(() => { dismissRef.current = dismiss })
  useStackedEscape(fromReport, dismiss)
  const backToReport = () => {
    if (mode.kind === 'edit') void editExit.leave(() => onClose())
    else onClose()
  }

  return createPortal(
    <dialog open aria-label={title} className={`fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none items-end justify-center border-0 bg-transparent p-0 sm:items-center ${fromReport ? 'z-[10000]' : 'z-[9999]'}`}>
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-black/50 animate-fade-in-backdrop" onClick={dismiss} />
      <div className="relative flex max-h-[94dvh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl animate-slide-up-modal sm:max-h-[90dvh] sm:rounded-2xl">
        <div className="flex justify-center pt-2 sm:hidden"><span className="h-1 w-10 rounded-full bg-ink/[0.2]" /></div>
        {fromReport && <BackToReport onClick={backToReport} />}
        <div className="flex items-start gap-2 border-b border-ink/[0.09] px-5 pb-3 pt-3 sm:pt-5">
          {back && (
            <button type="button" onClick={() => (mode.kind === 'edit' ? leaveEdit() : goBack(back))} aria-label="Volver" className="-ml-2 rounded-lg p-1.5 text-ink-2 hover:bg-ink/[0.08]">
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[17px] font-bold text-ink">{title}</h2>
            <p className="truncate text-[12px] text-ink-2">{subtitle}</p>
          </div>
          <button type="button" onClick={dismiss} disabled={editExit.saving} aria-label={mode.kind === 'edit' ? 'Volver' : 'Cerrar'} className="rounded-xl bg-ink/[0.06] p-2 text-ink-2 hover:bg-ink/[0.12] disabled:opacity-40">
            <X className="h-4 w-4" />
          </button>
        </div>

        {(mode.kind === 'view' || mode.kind === 'move' || mode.kind === 'collect') && (
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 pb-safe">
          {mode.kind === 'collect' && (
            <>
              <CollectDetail
                job={mode.job}
                busy={busy}
                onUncollect={() => uncollect(mode.job)}
                onEditExtras={() => { setError(null); setMode({ kind: 'edit', job: mode.job, focus: 'extras', back: mode }) }}
                onViewJob={() => setMode({ kind: 'view', job: mode.job, back: mode })}
              />
              {error && <div className="mt-3 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626]">{error}</div>}
            </>
          )}
          {mode.kind === 'view' && (
            <>
              <JobDetail
                key={mode.job.id + mode.job.paymentStatus}
                job={mode.job}
                busy={busy}
                tracksTrip={tracksTrip(mode.job)}
                onTripChanged={message => refreshJob(mode.job.id, message)}
                onEmailed={() => refreshJob(mode.job.id, 'Enviado por correo')}
                fareCompany={fareCompanyOf(mode.job)}
                fromReport={fromReport}
                onFareChanged={message => refreshJob(mode.job.id, message)}
                onQuickSaved={(job, message) => {
                  setMode(m => (m.kind === 'view' && m.job.id === job.id ? { ...m, job } : m))
                  onChanged(message)
                }}
                onEdit={focus => { setError(null); setMode({ kind: 'edit', job: mode.job, focus, back: mode }) }}
                onDuplicate={() => {
                  const draft = draftFromJob(mode.job)
                  setError(null)
                  // La copia es un trabajo nuevo: nace por cobrar, aunque el original esté cobrado
                  setMode({ kind: 'create', prefill: { ...draft, date: getFloridaDateString(), paymentStatus: 'pending' } })
                }}
                onDelete={() => remove(mode.job)}
                onMove={() => { setError(null); setMode({ kind: 'move', jobs: [mode.job], back: mode.job }) }}
              />
              {error && <div className="mt-3 rounded-lg border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] text-[#dc2626]">{error}</div>}
            </>
          )}
          {mode.kind === 'move' && (
            <MoveToHourly
              jobs={mode.jobs}
              onDone={result => { onChanged(moveMessage(result)); onClose() }}
              onCancel={() => (mode.back ? setMode({ kind: 'view', job: mode.back }) : onClose())}
            />
          )}
        </div>
        )}
        {/* El formulario tiene su propio scroll y el botón de guardar fijo abajo */}
        {mode.kind === 'edit' && (
          <JobForm
            key={`edit-${mode.job.id}`}
            initial={draftFromJob(mode.job)}
            companies={companies}
            jobId={mode.job.id}
            busy={editExit.saving}
            error={error}
            submitLabel=""
            onSubmit={() => { /* se guarda al salir */ }}
            tripEntry={mode.job}
            onTripChanged={message => refreshJob(mode.job.id, message)}
            fare={mode.job.fare}
            focus={mode.focus}
            autoSave={{
              exitRef: editExit.exitRef,
              saving: editExit.saving,
              problem: editExit.problem,
              onDiscard: discardEdit,
              onKeepEditing: editExit.dismiss,
            }}
          />
        )}
        {mode.kind === 'create' && (
          <JobForm
            key={`create-${JSON.stringify(mode.prefill ?? {})}`}
            initial={{ ...emptyDraft(companies?.find(c => c.id === defaultCompanyId && !c.archived) ?? null), ...mode.prefill }}
            companies={companies}
            busy={busy === 'save'}
            error={error}
            submitLabel="Agregar trabajo"
            onSubmit={save}
            tripEntry={{ id: '' }}
            onTripChanged={onChanged}
          />
        )}
      </div>
    </dialog>,
    document.body
  )
}
