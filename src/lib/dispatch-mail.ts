// Trabajos que mandan por correo las compañías de limusinas que despachan con
// Limo Anywhere (LPC Transportation y Dignitary): «Dispatched Job for…», los
// «Conf#…» y «Here is your upcoming reservation…» (con MODIFIED cuando cambian)
// y la hoja del viaje en PDF (DriverTripSheet o Report). De ellos sale el
// trabajo: número, día y hora, servicio, vehículo, tarifa (Flat Rate y total),
// pasajeros, recogida, paradas, destino, vuelo, notas y cómo paga el cliente.
// Llegan directo o reenviados desde el correo del chofer (FW:/RV:). No se
// guardan teléfonos, correos, la casa del pasajero ni números de tarjeta.
// Sin dependencias: el HTML y el PDF llegan ya como texto, y se prueba suelto.

import { MAX_ROUTE_STOPS, type RouteStop } from './route-stops'

/** Quién despacha: la compañía que manda el correo */
export type DispatchSource = 'lpc' | 'dignitary'

export const DISPATCH_SOURCES: readonly { key: DispatchSource; name: string; domains: readonly string[] }[] = [
  { key: 'lpc', name: 'LPC Transportation', domains: ['larryslimo.com'] },
  { key: 'dignitary', name: 'Dignitary', domains: ['dignitaryservices.com'] },
]

/** Las direcciones de las que se aceptan trabajos (para la regla de reenvío) */
export const DISPATCH_ADDRESSES = ['information@larryslimo.com', 'info@dignitaryservices.com'] as const

export function sourceName(key: string): string {
  return DISPATCH_SOURCES.find(source => source.key === key)?.name ?? key
}

/** car: SUV, Sedan (Por Pago) · bus: Mini Coach, Sprinter, Motorcoach (Por Hora) */
export type VehicleClass = 'car' | 'bus'

/** dispatch: te lo asignaron · update: Conf# o reserva (MODIFIED si cambió) · cancel: lo cancelaron */
export type DispatchKind = 'dispatch' | 'update' | 'cancel'

export interface DispatchJob {
  source: DispatchSource
  kind: DispatchKind
  /** El correo dice MODIFIED: la compañía cambió algo del trabajo */
  modified: boolean
  /** Número de reserva: el número del trabajo */
  jobNumber: string
  /** Recogida en Florida: YYYY-MM-DD y HH:MM (24 h) */
  date: string | null
  time: string | null
  /** "To Port of Miami", "From Airport", "Hourly/As Directed"… */
  serviceType: string | null
  /** Código de la reserva: AIRA, AIRD, HRL, MPRTD… */
  serviceCode: string | null
  /** La unidad asignada: "(L)ABC-SUV", "BUS-13" */
  unit: string | null
  /** "Standard SUV (SUV)", "Sedan (SED)", "34 Passenger Mini Coach (COACH 34)" */
  vehicleType: string | null
  /** El modelo: "Chevy Subu...", "Temsa TS30..." */
  car: string | null
  vehicleClass: VehicleClass | null
  /** Job Rates: la tarifa base (Flat Rate) y el total del viaje */
  baseRate: number | null
  totalRate: number | null
  pax: number | null
  passenger: string | null
  pickup: string | null
  dropoff: string | null
  /**
   * Las paradas extra (ST) y las esperas (WT) entre la recogida y el destino,
   * en el orden de la hoja. [] si la hoja no trae ninguna; null si el correo
   * no trae la hoja del viaje (no se sabe: no borra las que ya había)
   */
  stops: RouteStop[] | null
  /** Vuelo: "From/To: MIA …, Flt# 1234, ETA/ETD: 18:30:00" */
  flight: string | null
  /** Notas del trabajo (Job Notes / Trip Notes) */
  notes: string | null
  /** Mensaje del despachador (Personal Message) */
  message: string | null
  /** Cómo paga el cliente: "CC", "Amex", "Direct Bill/Invoice", "Cash" */
  payment: string | null
}

export interface MailInput {
  /** Dirección de quien lo manda (el chofer, si lo reenvió) */
  from: string | null
  subject: string
  /** El cuerpo como texto (el HTML pasado por htmlToText, o el texto plano) */
  text: string
  /** Texto de los PDF adjuntos (la hoja del viaje) */
  pdfTexts?: readonly string[]
}

export type DispatchReading =
  | { ok: true; job: DispatchJob }
  /** sender: no es de una compañía conocida · not_job: no es un correo de un trabajo */
  | { ok: false; reason: 'sender' | 'not_job' }

export const DISPATCH_LIMITS = {
  passenger: 80,
  place: 200,
  flight: 200,
  notes: 1000,
  message: 500,
  serviceType: 80,
  unit: 40,
  vehicleType: 60,
  car: 60,
  payment: 60,
  stops: MAX_ROUTE_STOPS,
} as const

// ── Texto ─────────────────────────────────────────────────────────────────────

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

function decodeEntities(text: string): string {
  return text.replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : match
    }
    return ENTITIES[code.toLowerCase()] ?? match
  })
}

/** Una línea sin espacios de más; las celdas de una tabla quedan separadas por tabuladores */
function tidyLine(line: string): string {
  return line.replaceAll(/[ \u00a0\u2000-\u200b\u202f\u205f\u3000\ufeff\r]+/g, ' ').replaceAll(/ *\t */g, '\t').trim()
}

/**
 * El HTML de un correo como texto: un renglón por párrafo, división, fila o
 * salto de línea, y las celdas de cada fila separadas por tabuladores.
 */
export function htmlToText(html: string): string {
  const text = html
    .replaceAll(/<!--[\s\S]*?-->/g, '')
    .replaceAll(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replaceAll(/<br\b[^>]*>/gi, '\n')
    .replaceAll(/<\/(?:td|th)\s*>/gi, '\t')
    .replaceAll(/<\/?(?:p|div|tr|li|ul|ol|h[1-6]|table|tbody|thead|tfoot|blockquote|section|article|header|footer|hr)\b[^>]*>/gi, '\n')
    .replaceAll(/<[^>]*>/g, '')
  return decodeEntities(text).split('\n').map(tidyLine).join('\n')
}

function flatLine(line: string): string {
  return line.replaceAll('\t', ' ').replaceAll(/ {2,}/g, ' ').trim()
}

function cap(text: string | null | undefined, max: number): string | null {
  const clean = text?.replaceAll(/\s+/g, ' ').trim()
  if (!clean) return null
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

/** Notas en varios renglones: se quedan los saltos de línea */
function capLines(lines: readonly string[], max: number): string | null {
  const text = lines.map(line => line.trim()).filter(Boolean).join('\n')
  if (!text) return null
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

const pad = (n: number) => String(n).padStart(2, '0')

/** "12/26/2026" → "2026-12-26" */
export function dateKeyOf(text: string | null | undefined): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text?.trim() ?? '')
  if (!match) return null
  const [month, day, year] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null
  return `${year}-${pad(month)}-${pad(day)}`
}

/** "11:00 AM" → "11:00", "12:15 AM" → "00:15", "07:42 PM" → "19:42" */
export function time24Of(text: string | null | undefined): string | null {
  const match = /^(\d{1,2}):(\d{2})\s*([AP])\.?\s*M\.?$/i.exec(text?.trim() ?? '')
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour < 1 || hour > 12 || minute > 59) return null
  const h24 = match[3].toUpperCase() === 'A' ? hour % 12 : (hour % 12) + 12
  return `${pad(h24)}:${pad(minute)}`
}

/** "1,350.00" → 1350; null si no es un monto o es 0.00 (la tarifa sin poner) */
function rateOf(text: string | undefined): number | null {
  if (!text) return null
  const n = Number(text.replaceAll(',', ''))
  return Number.isFinite(n) && n > 0 && n <= 100_000 ? Math.round(n * 100) / 100 : null
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i

function emailIn(text: string | null | undefined): string | null {
  return text ? EMAIL.exec(text)?.[0].toLowerCase() ?? null : null
}

const EMAILS = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
const PHONES = /(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}\b(?:\s*(?:x|ext\.?)\s*\d{1,5})?/gi
const CARDS = /\b(?:\d[ -]?){12,18}\d\b/g

/** Sin teléfonos, correos ni números de tarjeta (las notas del despacho a veces los traen) */
function scrub(text: string | null): string | null {
  if (!text) return null
  const clean = text
    .replaceAll(EMAILS, '')
    .replaceAll(CARDS, '')
    .replaceAll(PHONES, '')
    .split('\n')
    .map(line => line.replaceAll(/[ \t]{2,}/g, ' ').replace(/[\s,;:/-]+$/, '').trim())
    .filter(Boolean)
    .join('\n')
  return clean || null
}

/** La compañía que despacha según la dirección del remitente */
export function sourceOf(address: string | null | undefined): DispatchSource | null {
  const email = emailIn(address)
  const domain = email?.split('@')[1]
  if (!domain) return null
  return DISPATCH_SOURCES.find(source => source.domains.some(d => domain === d || domain.endsWith(`.${d}`)))?.key ?? null
}

// ── Reenvíos ──────────────────────────────────────────────────────────────────

const FORWARD_PREFIX = /^\s*(?:(?:re|fw|fwd|rv|tr|wg|enc|reenv)\s*:\s*)+/i
const FROM_LINE = /^\**(?:from|de|von|da)\**\s*:\s*(.+)$/i
const SUBJECT_LINE = /^\**(?:subject|asunto|betreff|oggetto|assunto)\**\s*:\s*(.+)$/i

/** El asunto sin "FW:", "RV:", "Fwd:"… */
export function stripForwardPrefix(subject: string): string {
  return subject.replace(FORWARD_PREFIX, '').trim()
}

/**
 * El correo original dentro de un reenvío: el primer encabezado "From:/De:"
 * de una compañía conocida y su "Subject:/Asunto:".
 */
function forwardedOriginal(lines: readonly string[]): { source: DispatchSource; subject: string | null } | null {
  for (let i = 0; i < lines.length; i++) {
    const from = FROM_LINE.exec(flatLine(lines[i]))
    const source = from ? sourceOf(from[1]) : null
    if (!source) continue
    for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
      const subject = SUBJECT_LINE.exec(flatLine(lines[j]))
      if (subject) return { source, subject: subject[1].trim() }
    }
    return { source, subject: null }
  }
  return null
}

// ── Asunto ────────────────────────────────────────────────────────────────────

const DISPATCHED_SUBJECT = /Dispatched Job for\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+at\s+(\d{1,2}:\d{2}\s*[AP]M)\b.*?booking number\s*#?\s*([A-Za-z0-9-]+)/i
const CONF_SUBJECT = /\bConf#\s*([A-Za-z0-9-]+)(?:\s+For\s+(.+?))?\s*(?:\[\s*(\d{1,2}\/\d{1,2}\/\d{4})\s*-\s*(\d{1,2}:\d{2}\s*[AP]M)\s*\])?\s*$/i
const UPCOMING_SUBJECT = /upcoming reservation,?\s*#?\s*([A-Za-z0-9-]+)/i
const CANCEL_SUBJECT = /\bcancel(?:l?ed|lation|s)?\b/i
const ANY_NUMBER = /(?:booking number|Conf#|reservation,?|Reservation#|Res#|Job #)\s*#?\s*(\d{4,})/i

interface SubjectInfo {
  kind: DispatchKind
  modified: boolean
  jobNumber: string
  date: string | null
  time: string | null
  passenger: string | null
}

function readSubject(subject: string): SubjectInfo | null {
  const modified = /^\s*MODIFIED\b/i.test(subject)
  const dispatched = DISPATCHED_SUBJECT.exec(subject)
  const conf = dispatched ? null : CONF_SUBJECT.exec(subject)
  const upcoming = dispatched || conf ? null : UPCOMING_SUBJECT.exec(subject)
  const number = dispatched?.[3] ?? conf?.[1] ?? upcoming?.[1] ?? ANY_NUMBER.exec(subject)?.[1] ?? null
  if (!number || !/\d/.test(number)) return null
  const base = {
    modified,
    jobNumber: number,
    date: dateKeyOf(dispatched?.[1] ?? conf?.[3]),
    time: time24Of(dispatched?.[2] ?? conf?.[4]),
    passenger: cap(scrub(conf?.[2] ?? null), DISPATCH_LIMITS.passenger),
  }
  // "CANCELLED Conf# …", "Cancelled Job … booking number …": antes del número
  // (no en el nombre del pasajero)
  if (CANCEL_SUBJECT.test(subject.slice(0, subject.indexOf(number)))) return { ...base, kind: 'cancel' }
  if (dispatched) return { ...base, kind: 'dispatch' }
  if (conf || upcoming) return { ...base, kind: 'update' }
  return null
}

// ── Correo «Dispatched Job» ───────────────────────────────────────────────────

interface BodyInfo {
  serviceType: string | null
  date: string | null
  time: string | null
  unit: string | null
  baseRate: number | null
  totalRate: number | null
  notes: string | null
  pax: number | null
  passenger: string | null
}

const PHONE_ONLY = /^[\d\s()+.\-x]{7,}$/i

function readDispatchBody(lines: readonly string[]): BodyInfo | null {
  const flat = lines.map(flatLine)
  const oneLine = flat.join(' ')
  const dispatched = /You have been dispatched an?\s+(.+?)\s+booking for\s+(?:[A-Za-z]+,?\s+)?(\d{1,2}\/\d{1,2}\/\d{4})\s+at\s+(\d{1,2}:\d{2}\s*[AP]M)/i.exec(oneLine)
  const rates = /Job Rates:\s*\$?\s*([\d,]+(?:\.\d{1,2})?)\s*\/\s*\$?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(oneLine)
  if (!dispatched && !rates) return null
  const unit = /You will be driving\s*(.*?)\.(?=\s|$)/i.exec(oneLine)?.[1]

  // Notas: de "Job Notes/Special Requests:" hasta los pasajeros
  const notesAt = flat.findIndex(line => /^Job Notes\s*\/\s*Special Requests:/i.test(line))
  const notes: string[] = []
  if (notesAt >= 0) {
    notes.push(flat[notesAt].replace(/^Job Notes\s*\/\s*Special Requests:\s*/i, ''))
    for (let i = notesAt + 1; i < flat.length && !/^(?:Passenger Information|Routing Information)\b/i.test(flat[i]); i++) notes.push(flat[i])
  }

  // Pasajeros: el número y el primer nombre (sin teléfonos)
  const paxAt = flat.findIndex(line => /^Passenger Information:/i.test(line))
  const pax = paxAt >= 0 ? /^Passenger Information:\s*(\d{1,3})/i.exec(flat[paxAt])?.[1] : undefined
  let passenger: string | null = null
  if (paxAt >= 0) {
    for (let i = paxAt + 1; i < flat.length && !/^Routing Information\b/i.test(flat[i]); i++) {
      if (flat[i] && !PHONE_ONLY.test(flat[i]) && !EMAIL.test(flat[i])) {
        passenger = cap(scrub(flat[i]), DISPATCH_LIMITS.passenger)
        break
      }
    }
  }

  return {
    serviceType: cap(dispatched?.[1], DISPATCH_LIMITS.serviceType),
    date: dateKeyOf(dispatched?.[2]),
    time: time24Of(dispatched?.[3]),
    unit: cap(unit, DISPATCH_LIMITS.unit),
    baseRate: rateOf(rates?.[1]),
    totalRate: rateOf(rates?.[2]),
    notes: capLines([scrub(notes.join('\n')) ?? ''], DISPATCH_LIMITS.notes),
    pax: pax ? Number(pax) : null,
    passenger,
  }
}

// ── Hoja del viaje (PDF o el HTML de los Conf#) ──────────────────────────────

interface SheetInfo {
  jobNumber: string | null
  serviceCode: string | null
  date: string | null
  time: string | null
  pax: number | null
  vehicleType: string | null
  car: string | null
  unit: string | null
  passenger: string | null
  pickup: string | null
  dropoff: string | null
  stops: RouteStop[] | null
  flight: string | null
  notes: string | null
  message: string | null
  payment: string | null
}

/** Un tipo de vehículo de la lista, con su código si lo trae: "34 Passenger Mini Coach (COACH 34)" */
const VEHICLE_TYPE = String.raw`(?:\d+\s+Passenger\s+)?(?:[A-Za-z]+\s+){0,2}?(?:SUV|Sedan|Motorcoach|Minicoach|Coach|Minibus|Bus|Sprinter|Van|Limousine|Limo|Shuttle|Suburban)(?:\s+Van)?(?:\s*\([^()]*\))?`
const ROW_WITH_TYPE = new RegExp(String.raw`^(\d{1,3})\s+(${VEHICLE_TYPE})(?=\s|$)\s*(.*)$`, 'i')
const ROW_WITH_CODE = /^(\d{1,3})\s+([^()]+?\([^()]*\))\s+(.*)$/

/**
 * El carro de la tabla: "Chevy Subu... ((L)ABC-SUV) XX11YY" → modelo y
 * unidad. Con `wholeCell` el texto es solo la celda del carro.
 */
function carOf(text: string, wholeCell = false): { car: string | null; unit: string | null } {
  const clean = text.trim()
  if (!clean || /^unassigned\b/i.test(clean)) return { car: null, unit: null }
  const match = /^(.*?)\s*\(((?:\([^()]*\))?[^()]+)\)/.exec(clean)
  // La unidad lleva letras: "(954) 555…" es el teléfono del chofer, no una unidad
  if (match && /[A-Za-z]/.test(match[2])) return { car: cap(match[1], DISPATCH_LIMITS.car), unit: cap(match[2], DISPATCH_LIMITS.unit) }
  // Sin la unidad no se sabe dónde termina el carro y empieza el chofer
  return { car: wholeCell && !match ? cap(clean, DISPATCH_LIMITS.car) : null, unit: null }
}

function readVehicleRow(raw: readonly string[], flat: readonly string[]): Pick<SheetInfo, 'pax' | 'vehicleType' | 'car' | 'unit'> {
  const none = { pax: null, vehicleType: null, car: null, unit: null }
  const header = flat.findIndex(line => /^# of Pax\b/i.test(line))
  if (header < 0) return none
  const rows: string[] = []
  let firstRaw = ''
  for (let i = header + 1; i < Math.min(flat.length, header + 8); i++) {
    if (/^Passenger (?:&|and) Routing/i.test(flat[i])) break
    if (!flat[i]) {
      if (rows.length > 0) break
      continue
    }
    if (rows.length === 0) firstRaw = raw[i]
    rows.push(flat[i])
  }
  if (rows.length === 0) return none

  // En el HTML cada dato va en su celda: pasajeros, tipo, carro, chofer
  const cells = firstRaw.split('\t').map(cell => cell.trim()).filter(Boolean)
  if (cells.length >= 3 && /^\d{1,3}$/.test(cells[0])) {
    return { pax: Number(cells[0]), vehicleType: cap(cells[1], DISPATCH_LIMITS.vehicleType), ...carOf(cells[2], true) }
  }
  // En el PDF va todo seguido, a veces en dos renglones
  const row = rows.join(' ')
  const match = ROW_WITH_TYPE.exec(row) ?? ROW_WITH_CODE.exec(row)
  if (match) return { pax: Number(match[1]), vehicleType: cap(match[2], DISPATCH_LIMITS.vehicleType), ...carOf(match[3]) }
  const pax = /^(\d{1,3})\b/.exec(row)?.[1]
  return { ...none, pax: pax ? Number(pax) : null }
}

// PU: la recogida · DO: el destino · ST (y SP): una parada extra · WT: una espera
const STOP = /^(PU|DO|ST|WT|SP)\d*\s*:\s*(.*)$/i
const ROUTING_LABEL = /^(?:Notes\/Comments|Notes:|Trip Notes:|Pax Notes:|Special Requests:|Linked Trips Info:|Pmt Type|Charges & Fees|Group Name:|Occasion:|Passenger:|Phone:|Addt|Gratuity|Billing Contact|Bill To:|Primary Passenger:)/i

/** Un lugar de la ruta sin la hora vacía ("-- :"), sin el país y con el vuelo aparte */
function placeOf(text: string): { place: string | null; flight: string | null } {
  let place = text.replace(/^(?:--|\d{1,2}:\d{2}(?:\s*[AP]M)?)?\s*:\s*/i, '').replaceAll(/\s+/g, ' ').trim()
  place = place.replace(/\s*\((?:United States(?: of America)?|USA|US)?\)\s*$/i, '').trim()
  let flight: string | null = null
  const at = place.search(/\s*,?\s*(?:From\/To:|Term\/Gate:|Flt#|ETA\/ETD:)/i)
  if (at > 0) {
    flight = cap(place.slice(at).replace(/^[\s,]+/, ''), DISPATCH_LIMITS.flight)
    place = place.slice(0, at).replace(/[\s,/]+$/, '')
  }
  return { place: cap(place, DISPATCH_LIMITS.place), flight }
}

interface RouteInfo {
  pickup: string | null
  dropoff: string | null
  /** null: la hoja no trae la ruta (ni PU, ni DO, ni paradas) */
  stops: RouteStop[] | null
  flight: string | null
  /** "Notes: MEET AND GREET" debajo de una parada */
  routeNotes: string[]
}

function readRoute(flat: readonly string[]): RouteInfo {
  const start = flat.findIndex(line => /^Passenger (?:&|and) Routing Information/i.test(line))
  const end = flat.findIndex((line, i) => i > start && /^Notes\/Comments\b/i.test(line))
  const lines = flat.slice(start >= 0 ? start + 1 : 0, end > start ? end : flat.length)
  const found: { kind: string; place: string | null; flight: string | null }[] = []
  const routeNotes: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const note = found.length > 0 ? /^Notes:\s*(.+)$/i.exec(lines[i]) : null
    if (note) routeNotes.push(note[1])
    const stop = STOP.exec(lines[i])
    if (!stop) continue
    let text = stop[2]
    let j = i + 1
    // El PDF corta los renglones largos: el lugar sigue en el renglón de abajo
    while (j < lines.length && lines[j] && !STOP.test(lines[j]) && !ROUTING_LABEL.test(lines[j])) text += ` ${lines[j++]}`
    found.push({ kind: stop[1].toUpperCase(), ...placeOf(text) })
    i = j - 1
  }
  const pickup = found.find(stop => stop.kind === 'PU') ?? null
  const dropoff = [...found].reverse().find(stop => stop.kind === 'DO') ?? null
  // Todas las demás, en el orden de la hoja: cada ST es una parada extra
  const stops = found
    .filter(stop => stop !== pickup && stop !== dropoff && stop.place)
    .slice(0, DISPATCH_LIMITS.stops)
    .map((stop): RouteStop => ({ kind: stop.kind === 'WT' ? 'wait' : 'stop', place: stop.place as string }))
  return {
    pickup: pickup?.place ?? null,
    dropoff: dropoff?.place ?? null,
    stops: found.length > 0 ? stops : null,
    flight: pickup?.flight ?? dropoff?.flight ?? found.find(stop => stop.flight)?.flight ?? null,
    routeNotes,
  }
}

/** "Trip Notes: …" y los renglones que siguen, hasta el próximo apartado */
function readTripNotes(flat: readonly string[], routeNotes: readonly string[]): string | null {
  const at = flat.findIndex(line => /^Trip Notes:/i.test(line))
  const notes = at < 0 ? [] : [flat[at].replace(/^Trip Notes:\s*/i, '')]
  for (let i = at + 1; at >= 0 && i < flat.length && flat[i] && !ROUTING_LABEL.test(flat[i]); i++) notes.push(flat[i])
  // "Meet And Greet" en las notas y "MEET AND GREET" en la recogida: una vez
  const seen = new Set<string>()
  const unique = [...notes, ...routeNotes].filter(line => {
    const key = line.trim().toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
  return capLines([scrub(unique.join('\n')) ?? ''], DISPATCH_LIMITS.notes)
}

/** "CC ** 0000 Unpaid" → "CC" (sin los números de la tarjeta ni el estado) */
function readPayment(flat: readonly string[]): string | null {
  const at = flat.findIndex(line => /^Pmt Type\b/i.test(line))
  if (at < 0) return null
  const line = flat.slice(at + 1, at + 4).find(Boolean)
  if (!line || /^Charges\b/i.test(line)) return null
  const type = line
    .replace(/\s+(?:un)?paid\b.*$/i, '')
    .replaceAll(/\s*(?:\*+|x{2,}|ending(?:\s+in)?)\s*\d*/gi, '')
    .replaceAll(/\s*\d{3,}\b/g, '')
    .trim()
  return cap(type, DISPATCH_LIMITS.payment)
}

function readPassenger(flat: readonly string[]): string | null {
  const line = flat.find(text => /^Passenger:\s*\S/i.test(text))
  if (line) return cap(scrub(line.replace(/^Passenger:\s*/i, '')), DISPATCH_LIMITS.passenger)
  const at = flat.findIndex(text => /^Primary Passenger:/i.test(text))
  if (at < 0) return null
  const same = flat[at].replace(/^Primary Passenger:\s*/i, '')
  const name = same || flat.slice(at + 1, at + 3).find(text => text && !PHONE_ONLY.test(text) && !EMAIL.test(text) && !/^[A-Za-z .#/]+:/.test(text))
  return cap(scrub(name ?? null), DISPATCH_LIMITS.passenger)
}

function readTripSheet(text: string): SheetInfo | null {
  const raw = text.split('\n').map(tidyLine)
  const flat = raw.map(flatLine)
  const joined = flat.join('\n')
  // En el HTML el dato puede ir en la celda de abajo: se aceptan saltos de línea
  const reservation = /Reservation#\s*([A-Za-z0-9-]*\d[A-Za-z0-9-]*)(?:[ \t]+([A-Z]{2,8})\b)?/.exec(joined)
  const date = /Pick-?up Date:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i.exec(joined)
  const time = /Pick-?up Time:\s*(\d{1,2}:\d{2}[ \t]*[AP]M)/i.exec(joined)
  if (!reservation && !date) return null
  const { routeNotes, ...route } = readRoute(flat)
  return {
    jobNumber: reservation?.[1] ?? null,
    serviceCode: reservation?.[2] ?? null,
    date: dateKeyOf(date?.[1]),
    time: time24Of(time?.[1]),
    ...readVehicleRow(raw, flat),
    passenger: readPassenger(flat),
    ...route,
    notes: readTripNotes(flat, routeNotes),
    message: cap(scrub(/^Personal Message:[ \t]*(.+)$/im.exec(joined)?.[1] ?? null), DISPATCH_LIMITS.message),
    payment: readPayment(flat),
  }
}

// ── Vehículo ──────────────────────────────────────────────────────────────────

const BUS_WORDS = /\b(?:bus|buses|coach|motor ?coach|mini ?coach|minibus|sprinter|shuttle|van|trolley)\b/i
const CAR_WORDS = /\b(?:suv|sedan|sed|suburban|subu|escalade|yukon|tahoe|navigator|expedition|denali)\b/i

/**
 * Carro (SUV o Sedan: Por Pago) o bus (Mini Coach, Sprinter, Motorcoach: Por
 * Hora). Manda la unidad asignada, luego el tipo y el modelo. null si no se
 * sabe: el chofer elige a qué compañía va.
 */
export function vehicleClassOf(...texts: readonly (string | null | undefined)[]): VehicleClass | null {
  for (const text of texts) {
    if (!text) continue
    if (BUS_WORDS.test(text)) return 'bus'
    if (CAR_WORDS.test(text)) return 'car'
  }
  return null
}

/** Servicio de un código de reserva que ya se vio en los correos */
const SERVICE_CODES: Readonly<Record<string, string>> = {
  AIRA: 'From Airport',
  AIRD: 'To Airport',
  HRL: 'Hourly/As Directed',
  MPRTD: 'To Port of Miami',
}

// ── El correo completo ───────────────────────────────────────────────────────

/** Las notas del correo y, debajo, los renglones de la hoja que no traía ("MEET AND GREET") */
function mergeNotes(first: string | null | undefined, second: string | null | undefined): string | null {
  if (!first || !second) return first ?? second ?? null
  const have = first.toLowerCase()
  const extra = second.split('\n').filter(line => line && !have.includes(line.toLowerCase()))
  return capLines([first, ...extra], DISPATCH_LIMITS.notes)
}

/**
 * Lee un correo de trabajo de LPC Transportation o Dignitary, directo o
 * reenviado. El número del trabajo sale del asunto; lo demás, del cuerpo y de
 * la hoja del viaje (lo del cuerpo manda).
 */
export function readDispatchMail(mail: MailInput): DispatchReading {
  const lines = mail.text.split('\n').map(tidyLine)
  const direct = sourceOf(mail.from)
  const forwarded = direct ? null : forwardedOriginal(lines)
  const source = direct ?? forwarded?.source ?? null
  if (!source) return { ok: false, reason: 'sender' }

  const subject = readSubject(stripForwardPrefix(mail.subject))
    ?? (forwarded?.subject ? readSubject(stripForwardPrefix(forwarded.subject)) : null)
  if (!subject) return { ok: false, reason: 'not_job' }

  const body = subject.kind === 'dispatch' ? readDispatchBody(lines) : null
  // La hoja del viaje: en los Conf# va en el cuerpo; en todos, en el PDF.
  // Una hoja de otro trabajo (otro número) no cuenta.
  const sheets = [subject.kind === 'dispatch' ? null : readTripSheet(lines.join('\n')), ...(mail.pdfTexts ?? []).map(readTripSheet)]
    .filter((sheet): sheet is SheetInfo => sheet !== null && (!sheet.jobNumber || sheet.jobNumber === subject.jobNumber))
  const fromSheets = <K extends keyof SheetInfo>(key: K): SheetInfo[K] | null => {
    for (const sheet of sheets) {
      const value = sheet[key]
      if (value !== null && !(Array.isArray(value) && value.length === 0)) return value
    }
    return null
  }

  const unit = body?.unit ?? fromSheets('unit')
  const vehicleType = fromSheets('vehicleType')
  const car = fromSheets('car')
  const serviceCode = fromSheets('serviceCode')
  return {
    ok: true,
    job: {
      source,
      kind: subject.kind,
      modified: subject.modified,
      jobNumber: subject.jobNumber,
      date: subject.date ?? body?.date ?? fromSheets('date'),
      time: subject.time ?? body?.time ?? fromSheets('time'),
      serviceType: body?.serviceType ?? (serviceCode ? SERVICE_CODES[serviceCode] ?? null : null),
      serviceCode,
      unit,
      vehicleType,
      car,
      vehicleClass: vehicleClassOf(unit, vehicleType, car),
      baseRate: body?.baseRate ?? null,
      totalRate: body?.totalRate ?? null,
      pax: body?.pax ?? fromSheets('pax'),
      passenger: body?.passenger ?? subject.passenger ?? fromSheets('passenger'),
      pickup: fromSheets('pickup'),
      dropoff: fromSheets('dropoff'),
      // La primera hoja con paradas; si ninguna trae pero sí la ruta, no hay paradas
      stops: fromSheets('stops') ?? (sheets.some(sheet => sheet.stops) ? [] : null),
      flight: fromSheets('flight'),
      notes: mergeNotes(body?.notes, fromSheets('notes')),
      message: fromSheets('message'),
      payment: fromSheets('payment'),
    },
  }
}

// ── Para el trabajo de la app ────────────────────────────────────────────────

/** "Standard SUV (SUV)" → "Standard SUV" */
export function vehicleTypeLabel(vehicleType: string | null | undefined): string | null {
  return cap(vehicleType?.replace(/\s*\([^()]*\)\s*$/, ''), DISPATCH_LIMITS.vehicleType)
}

/** "Do not collect" en las notas: el cliente ya pagó; en efectivo, se le cobra */
export function collectOf(notes: string | null | undefined, payment: string | null | undefined): boolean | null {
  if (notes && /\b(?:do not|don'?t|no)\s+collect\b/i.test(notes)) return false
  if (payment && /^cash\b/i.test(payment)) return true
  return null
}

/** El método de cobro como lo guarda la tarifa del trabajo */
export function billingOf(payment: string | null | undefined): string | null {
  if (!payment) return null
  if (/^(?:cc|credit|amex|american express|visa|mc|master ?card|discover|card)\b/i.test(payment)) return 'Credit Card'
  return payment
}
