// Encuentra una dirección escrita a mano, con abreviaturas o con errores de
// escritura, para calcular la ruta del viaje.
//
// Usa dos buscadores gratuitos de OpenStreetMap:
// - Photon, que tolera mejor las palabras mal escritas y conoce más números de casa.
// - Nominatim, como respaldo.
//
// Prueba la dirección tal cual y también solo el número y la calle, escrita de
// otras formas ("1st" o "First"). De todo lo encontrado se queda con lo que mejor
// coincide con lo escrito: el mismo número de casa, la misma calle, y la ciudad
// o el código postal aunque tengan una letra o un número cambiado. Así
// "506 s 1st st Inmokalee fl 33142" encuentra 506 South First Street, Immokalee
// (34142), y no un 506 Southwest 1st Street de otra ciudad.

import { isValidCoordinate } from './geo'

const USER_AGENT = 'Meditron time clock (meditron-liart.vercel.app)'
const PHOTON_URL = 'https://photon.komoot.io/api/'
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search'
/** Florida para Photon (oeste, sur, este, norte): solo para buscar la calle sin ciudad */
const FLORIDA_BBOX = '-87.7,24.3,-79.8,31.1'
/** Florida para Nominatim (oeste, norte, este, sur): da preferencia sin excluir otros estados */
const FLORIDA_VIEWBOX = '-87.7,31.1,-79.8,24.3'
const FLORIDA_CENTER = { lat: '27.8', lon: '-81.7' }
/** Nominatim pide como máximo una búsqueda por segundo */
const NOMINATIM_GAP_MS = 1100
/** Coincidencia suficiente para usar el lugar */
const ACCEPT = 0.65
/** Coincidencia tan buena que no hace falta seguir buscando */
const CONFIDENT = 0.85
/** Cuánto vale un lugar fuera de Florida comparado con uno adentro */
const OUTSIDE_FLORIDA = 0.75

export interface Place {
  latitude: number
  longitude: number
  /** Cómo se llama lo que se encontró (para que la persona lo confirme) */
  label: string
}

interface Candidate extends Place {
  /** Todas las palabras del lugar, normalizadas */
  readonly words: readonly string[]
  readonly houseNumber: string | null
  readonly postcode: string | null
}

/** Lo que escribió la persona, separado en partes */
interface Typed {
  /** Palabras normalizadas que tienen que aparecer en el lugar (sin el estado ni el código postal) */
  readonly words: readonly string[]
  readonly houseNumber: string | null
  readonly zip: string | null
  /** Palabras de la ciudad (lo que va después de la calle) */
  readonly locality: readonly string[]
  /** Número y calle tal como se escribieron */
  readonly street: readonly string[]
}

// ── Palabras ──────────────────────────────────────────────────────────────────

/** Formas largas → la abreviatura (así "South First Street" y "S 1st St" son iguales) */
const CANONICAL: Record<string, string> = {
  north: 'n', south: 's', east: 'e', west: 'w',
  northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
  street: 'st', saint: 'st', avenue: 'ave', av: 'ave', road: 'rd', drive: 'dr',
  boulevard: 'blvd', lane: 'ln', court: 'ct', place: 'pl', terrace: 'ter', terr: 'ter',
  circle: 'cir', highway: 'hwy', parkway: 'pkwy', trail: 'trl', square: 'sq',
  fort: 'ft', mount: 'mt',
}
const ORDINAL_WORDS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth']
/** Tipos de calle: lo que viene después es la ciudad */
const STREET_TYPES = new Set(['st', 'ave', 'rd', 'dr', 'blvd', 'ln', 'ct', 'pl', 'ter', 'cir', 'hwy', 'pkwy', 'trl', 'sq', 'way', 'loop', 'run', 'row', 'path', 'pass', 'xing', 'aly', 'walk', 'pike', 'expy', 'fwy'])
const DIRECTIONS = new Set(['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'])
/** El estado no ayuda a distinguir (todo es Florida) */
const IGNORED = new Set(['fl', 'florida', 'usa'])
/** "Apt 4", "Unit B", "Suite 200": se quitan con lo que sigue */
const UNIT_WORDS = new Set(['apt', 'apartment', 'unit', 'ste', 'suite'])

function ordinalSuffix(n: number): string {
  if (n % 100 >= 11 && n % 100 <= 13) return 'th'
  return ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replaceAll(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9#]+/)
    .filter(Boolean)
}

function canonical(word: string): string {
  const ordinal = ORDINAL_WORDS.indexOf(word)
  if (ordinal >= 0) return `${ordinal + 1}${ordinalSuffix(ordinal + 1)}`
  return CANONICAL[word] ?? word
}

/** Quita el número de apartamento o suite ("apt 4", "#4") */
function withoutUnits(words: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < words.length; i++) {
    if (words[i].startsWith('#')) continue
    if (UNIT_WORDS.has(words[i])) { i++; continue }
    out.push(words[i])
  }
  return out
}

function parseTyped(address: string): Typed {
  const segments = address.split(',')
  const raw = withoutUnits(tokens(address))
  // Código postal: 5 números al final (con o sin los 4 de después)
  let end = raw.length
  if (end >= 2 && /^\d{4}$/.test(raw[end - 1]) && /^\d{5}$/.test(raw[end - 2])) end--
  const zip = end > 0 && /^\d{5}$/.test(raw[end - 1]) ? raw[end - 1] : null
  const body = raw.slice(0, zip ? end - 1 : end)
  const houseNumber = body.length > 1 && /^\d+[a-z]?$/.test(body[0]) ? body[0] : null

  // Dónde termina la calle: en la primera coma, o en el tipo de calle (St, Ave, Dr...)
  let streetLength = body.length
  if (segments.length > 1) {
    streetLength = Math.min(body.length, withoutUnits(tokens(segments[0])).length)
  } else if (houseNumber) {
    const typeAt = body.findIndex((w, i) => i >= 2 && STREET_TYPES.has(canonical(w)))
    if (typeAt >= 0) streetLength = typeAt + 1 + (DIRECTIONS.has(canonical(body[typeAt + 1] ?? '')) ? 1 : 0)
  }

  const keep = (w: string) => !IGNORED.has(w)
  return {
    words: body.filter(keep).map(canonical),
    houseNumber,
    zip,
    locality: body.slice(streetLength).filter(keep).map(canonical),
    street: body.slice(0, streetLength),
  }
}

/** Distancia de edición (letras cambiadas, de más o de menos) */
function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = row
  }
  return prev[b.length]
}

/** Qué tan bien aparece una palabra escrita en el lugar: 1 igual, 0.8 o 0.7 con errores, 0 no está */
function wordMatch(word: string, place: readonly string[]): number {
  if (place.includes(word)) return 1
  // Los números (de casa, de calle) tienen que ser exactos
  if (word.length < 5 || /\d/.test(word)) return 0
  let best = 0
  for (const other of place) {
    if (Math.abs(other.length - word.length) > 2 || /\d/.test(other)) continue
    const distance = editDistance(word, other)
    if (distance === 1) best = Math.max(best, 0.8)
    else if (distance === 2 && word.length >= 8) best = Math.max(best, 0.7)
  }
  return best
}

/** Código postal: igual 1, con un número cambiado 0.5 */
function zipMatch(zip: string, postcode: string | null): number {
  const other = postcode?.slice(0, 5)
  if (!other) return 0
  if (other === zip) return 1
  let different = 0
  for (let i = 0; i < 5; i++) if (other[i] !== zip[i]) different++
  return different === 1 ? 0.5 : 0
}

interface Scored { readonly candidate: Candidate; readonly score: number; readonly localityOk: boolean }

function scoreCandidate(typed: Typed, candidate: Candidate): Scored | null {
  // Otro número de casa: es otro lugar
  if (typed.houseNumber && candidate.houseNumber && candidate.houseNumber.toLowerCase().replaceAll(/\s/g, '') !== typed.houseNumber) return null
  let total = 0
  for (const word of typed.words) total += wordMatch(word, candidate.words)
  const zip = typed.zip ? zipMatch(typed.zip, candidate.postcode) : 0
  if (typed.zip) total += zip
  const count = typed.words.length + (typed.zip ? 1 : 0)
  // Está en la ciudad o el código postal escritos (o no se escribió ninguno)
  const localityOk = (typed.locality.length === 0 && !typed.zip)
    || (typed.locality.length > 0 && typed.locality.every(w => wordMatch(w, candidate.words) >= 0.7))
    || zip === 1
  // Los viajes son en Florida: lo de otros estados vale menos ("Hialeh" es Hialeah, no una "Hialeh Drive" lejos)
  const inFlorida = candidate.latitude >= 24.3 && candidate.latitude <= 31.1 && candidate.longitude >= -87.7 && candidate.longitude <= -79.8
  const score = (count === 0 ? 0 : total / count) * (inFlorida ? 1 : OUTSIDE_FLORIDA)
  return { candidate, score, localityOk }
}

function bestOf(typed: Typed, candidates: readonly Candidate[]): Scored | null {
  let best: Scored | null = null
  for (const candidate of candidates) {
    const scored = scoreCandidate(typed, candidate)
    if (scored && (!best || scored.score > best.score)) best = scored
  }
  return best
}

/** Formas de escribir solo el número y la calle: "506 s first st" y "506 s 1st st" */
function streetQueries(typed: Typed): string[] {
  const asWords = typed.street.map(w => {
    const n = /^(\d+)(st|nd|rd|th)$/.exec(w)
    return n && Number(n[1]) <= ORDINAL_WORDS.length ? ORDINAL_WORDS[Number(n[1]) - 1] : w
  })
  const asNumbers = typed.street.map(w => (ORDINAL_WORDS.includes(w) ? canonical(w) : w))
  return [...new Set([asWords, typed.street, asNumbers].map(words => words.join(' ')))]
}

// ── Buscadores ────────────────────────────────────────────────────────────────

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] }
  properties?: {
    name?: string; housenumber?: string; street?: string; city?: string; district?: string
    locality?: string; county?: string; state?: string; postcode?: string; countrycode?: string
  }
}

/** null = el servicio no respondió */
async function photon(query: string, onlyFlorida: boolean): Promise<Candidate[] | null> {
  // Sin "lang": con lang=en Photon cambia la calle de algunos lugares por la de otra vía cercana
  const params = new URLSearchParams({ q: query, limit: onlyFlorida ? '15' : '8' })
  if (onlyFlorida) params.set('bbox', FLORIDA_BBOX)
  else { params.set('lat', FLORIDA_CENTER.lat); params.set('lon', FLORIDA_CENTER.lon) }
  try {
    const res = await fetch(`${PHOTON_URL}?${params}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(6000),
      cache: 'no-store',
    })
    if (!res.ok) return null
    const data = await res.json() as { features?: PhotonFeature[] }
    return (data.features ?? []).flatMap((feature): Candidate[] => {
      const p = feature.properties ?? {}
      const [longitude, latitude] = feature.geometry?.coordinates ?? [Number.NaN, Number.NaN]
      if (p.countrycode?.toUpperCase() !== 'US' || !isValidCoordinate(latitude, longitude)) return []
      const address = [p.housenumber, p.street].filter(Boolean).join(' ')
      const town = p.city ?? p.locality ?? p.district
      const label = [p.name, address, town].filter((part, i, all) => part && all.indexOf(part) === i).join(', ')
      const text = [p.name, p.housenumber, p.street, p.city, p.district, p.locality, p.county, p.postcode].filter(Boolean).join(' ')
      return [{
        latitude, longitude,
        label: label || text,
        words: tokens(text).map(canonical),
        houseNumber: p.housenumber ?? null,
        postcode: p.postcode ?? null,
      }]
    })
  } catch {
    return null
  }
}

interface NominatimResult {
  lat: string; lon: string; display_name: string
  address?: { house_number?: string; postcode?: string }
}

let nextNominatimAt = 0

/** null = el servicio no respondió */
async function nominatim(query: string): Promise<Candidate[] | null> {
  const wait = nextNominatimAt - Date.now()
  nextNominatimAt = Math.max(Date.now(), nextNominatimAt) + NOMINATIM_GAP_MS
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
  const params = new URLSearchParams({
    format: 'jsonv2', limit: '5', countrycodes: 'us', addressdetails: '1', viewbox: FLORIDA_VIEWBOX, q: query,
  })
  try {
    const res = await fetch(`${NOMINATIM_URL}?${params}`, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    })
    if (!res.ok) return null
    const results = await res.json() as NominatimResult[]
    return results.flatMap((r): Candidate[] => {
      const latitude = Number(r.lat)
      const longitude = Number(r.lon)
      if (!isValidCoordinate(latitude, longitude)) return []
      return [{
        latitude, longitude,
        // "Hard Rock Stadium, 347, Don Shula Drive, ..." → las 3 primeras partes
        label: r.display_name.split(', ').slice(0, 3).join(', '),
        words: tokens(r.display_name).map(canonical),
        houseNumber: r.address?.house_number ?? null,
        postcode: r.address?.postcode ?? null,
      }]
    })
  } catch {
    return null
  }
}

const toPlace = ({ latitude, longitude, label }: Candidate): Place => ({ latitude, longitude, label })

/**
 * El lugar que mejor coincide con lo escrito, o null si no se encontró.
 * Lanza un error si ningún buscador respondió (no es lo mismo que "no existe").
 */
export async function findAddress(address: string): Promise<Place | null> {
  const typed = parseTyped(address)
  if (typed.words.length === 0) return null
  const found: Candidate[] = []
  let answered = false
  const add = (candidates: Candidate[] | null) => {
    if (!candidates) return
    answered = true
    found.push(...candidates)
  }

  // 1. Tal cual se escribió
  const direct = await photon(address, false)
  add(direct)
  let best = bestOf(typed, found)
  if (best && best.score >= CONFIDENT) return toPlace(best.candidate)

  // 2. Solo número y calle, en Florida, escrita de varias formas: la ciudad o
  // el código postal mal escritos ya no estorban, y se comparan después
  if (typed.houseNumber && typed.street.length > 1) {
    for (const query of streetQueries(typed)) {
      add(await photon(query, true))
      best = bestOf(typed, found)
      if (best && best.score >= CONFIDENT) return toPlace(best.candidate)
    }
  }

  // 3. El otro buscador
  const backup = await nominatim(address)
  add(backup)
  if (!answered) throw new Error('Los buscadores de direcciones no respondieron')
  best = bestOf(typed, found)
  if (best && (best.score >= ACCEPT || (best.localityOk && best.score >= 0.5))) return toPlace(best.candidate)

  // Nombres de lugares sin número ("Hard Rock Stadium"): lo primero que se encontró
  if (!typed.houseNumber) {
    const first = direct?.[0] ?? backup?.[0]
    if (first) return toPlace(first)
  }
  return null
}
