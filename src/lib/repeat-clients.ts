// Clientes que repites. Un trabajo es de un cliente que ya llevaste cuando un
// trabajo de ANTES de la MISMA compañía es de ese cliente:
//   - el mismo nombre y apellido (el del pasajero o la descripción del
//     trabajo), aunque uno de los dos no tenga la dirección; o
//   - un nombre que se le parece (con una inicial, "Ana P.", o uno solo, "Ana")
//     y la misma dirección (la recogida o el destino de uno es la recogida o el
//     destino del otro).
// Dos nombres distintos nunca son el mismo cliente aunque vayan al mismo sitio:
// un hotel o el aeropuerto los comparten muchos. La tarjeta lleva cuántas veces
// lo llevaste antes: de 1 a 5 estrellas y, con más, una estrella y el número
// (RepeatStars).
//
// Solo compara lo que la app ya guarda: no guarda nada nuevo. Nunca cuenta los
// trabajos de otra compañía (los que no tienen compañía cuentan entre ellos), y
// el mismo número de trabajo es el mismo viaje, no una vez más.
//
// Nombres: sin tildes ni mayúsculas, en cualquier orden ("Prueba, Ana" = "Ana
// Prueba") y con o sin el segundo nombre ("Ana María Prueba" = "Ana Prueba").
// Una inicial vale por un nombre ("Ana P." = "Ana Prueba") si el otro sí es
// igual entero, pero entonces también tiene que coincidir la dirección.
// Direcciones: sin puntuación, el estado ni el país, con
// "Street" = "St" y demás; la más corta tiene que caber entera en la otra ("200
// Ocean Dr" está en "Hotel Ejemplo, 200 Ocean Dr Miami Beach, FL 33139"). Los
// aeropuertos van por su código ("MIA - Miami International Airport / UA").
//
// Propinas: cada viaje de antes trae la propina que anotaste en él (la que te
// dio el cliente, no la fija de la compañía). La tarjeta dice en cuántos te dio
// propina y cuánto en total, y el historial muestra esos viajes.
// No usa la base de datos: se prueba con node directamente.

/** Un trabajo hecho o por hacer, con lo que dice quién es el cliente */
export interface ClientVisit {
  readonly id: string
  /** Su compañía (null: sin compañía) */
  readonly companyId: string | null
  readonly jobNumber: string | null
  /** Cuándo fue o será (ms): cuentan las visitas de antes */
  readonly at: number
  /** El pasajero o el cliente */
  readonly name: string | null
  /** Otro nombre del mismo trabajo, si dice otro (la descripción cuando el pasajero es otro): también lo reconoce */
  readonly otherName?: string | null
  /** La recogida y el destino (los que haya) */
  readonly places: readonly (string | null | undefined)[]
  /** La propina que te dio el cliente en ese viaje (la que anotaste; 0 o nada: ninguna) */
  readonly tip?: number
  /** De dónde sale: un trabajo de Por Pago, uno de Por Hora o un próximo (todavía sin hacer) */
  readonly source?: 'payment' | 'hourly' | 'upcoming'
}

/** Lo que dice la tarjeta de un cliente que repites */
export interface RepeatSummary {
  /** Las veces que lo llevaste antes */
  readonly repeats: number
  /** En cuántas de ellas te dio propina */
  readonly tips: number
  /** Cuánto te dio de propina en total */
  readonly tipTotal: number
}

interface PlaceKey {
  /** El código del aeropuerto ("mia"), si es un aeropuerto */
  readonly airport: string | null
  readonly words: ReadonlySet<string>
}

interface VisitKey {
  readonly visit: ClientVisit
  /** Sus nombres (el del pasajero y el de la descripción, si son distintos), en palabras */
  readonly names: readonly (readonly string[])[]
  readonly places: readonly PlaceKey[]
  readonly number: string | null
}

/** Sin tildes y en minúsculas */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'sr', 'sra', 'srta', 'don', 'dona', 'sir'])

/** Las palabras del nombre, en su orden y sin "Mr." ni números: "Prueba, Ana (VIP)" → ["prueba", "ana"] */
export function nameWords(name: string | null | undefined): string[] {
  if (!name) return []
  return plain(name)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/['’`]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(word => word && !TITLES.has(word) && !/^\d+$/.test(word))
}

/** Una palabra del nombre que vale por la otra: igual, o la inicial de la otra */
const fits = (x: string, y: string) => x === y || (x.length === 1 && y.startsWith(x)) || (y.length === 1 && x.startsWith(y))
/** Igual entera (no solo la inicial) */
const whole = (x: string, y: string) => x === y && x.length > 1

/** El mismo nombre: el primero y el último valen, y al menos uno es igual entero (en cualquier orden) */
export function sameName(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) return false
  if (a.length === 1 || b.length === 1) return a.length === b.length && whole(a[0], b[0])
  const first = a[0]
  const last = a[a.length - 1]
  const pair = (f: string, l: string) => fits(first, f) && fits(last, l) && (whole(first, f) || whole(last, l))
  return pair(b[0], b[b.length - 1]) || pair(b[b.length - 1], b[0])
}

/** Nombre y apellido: dos palabras o más, la primera y la última enteras (no una inicial) */
const isFullName = (name: readonly string[]) => name.length >= 2 && name[0].length > 1 && name[name.length - 1].length > 1

/**
 * El mismo nombre y apellido, enteros, en cualquier orden y con o sin el
 * segundo nombre: basta para saber que es el mismo cliente, sin la dirección
 */
export function sameFullName(a: readonly string[], b: readonly string[]): boolean {
  if (!isFullName(a) || !isFullName(b)) return false
  const first = a[0]
  const last = a[a.length - 1]
  return (first === b[0] && last === b[b.length - 1]) || (first === b[b.length - 1] && last === b[0])
}

/** Las palabras con que se busca un nombre: la primera y la última, enteras */
function nameAnchors(name: readonly string[]): string[] {
  if (name.length === 0) return []
  const ends = name.length === 1 ? [name[0]] : [name[0], name[name.length - 1]]
  return [...new Set(ends.filter(word => word.length > 1))]
}

const SHORT: Readonly<Record<string, string>> = {
  street: 'st', avenue: 'ave', av: 'ave', drive: 'dr', road: 'rd', boulevard: 'blvd', lane: 'ln', court: 'ct',
  place: 'pl', parkway: 'pkwy', highway: 'hwy', terrace: 'ter', circle: 'cir', trail: 'trl', square: 'sq',
  north: 'n', south: 's', east: 'e', west: 'w', northeast: 'ne', northwest: 'nw', southeast: 'se', southwest: 'sw',
  suite: 'ste', apartment: 'apt', international: 'intl', fort: 'ft', mount: 'mt', saint: 'st',
}
/** Palabras que no dicen dónde es: el estado y las de enlace */
const NOISE = new Set(['fl', 'florida', 'the', 'of', 'and', 'de', 'la', 'el'])
/** El país al final: "…, FL 33133 US", "(United States of America)" */
const COUNTRY = /(?:[\s,(]+(?:united states(?: of america)?|usa|us)\)?)+\s*$/

/** El código de un aeropuerto: "MIA - Miami International Airport / UA", "Orlando International Airport (MCO)" o "MCO" */
function airportOf(original: string, text: string): string | null {
  const lead = /^\s*([a-z]{3})\s*[-–]/.exec(text)
  if (lead && /\b(?:airport|aeropuerto)\b/.test(text)) return lead[1]
  const inParens = /\(([a-z]{3})\)/.exec(text)
  if (inParens && /\b(?:airport|aeropuerto)\b/.test(text)) return inParens[1]
  if (/^\s*[A-Z]{3}\s*$/.test(original)) return text.trim()
  return null
}

export function placeKey(place: string | null | undefined): PlaceKey | null {
  if (!place?.trim()) return null
  const text = plain(place)
  const airport = airportOf(place, text)
  const words = new Set(
    text
      .replace(COUNTRY, '')
      .replace(/['’`]/g, '')
      .split(/[^a-z0-9]+/)
      .filter(Boolean)
      .map(word => SHORT[word] ?? word)
      .filter(word => !NOISE.has(word)),
  )
  return airport || words.size > 0 ? { airport, words } : null
}

/** La misma dirección: el mismo aeropuerto, o la más corta (de 2 palabras o más) cabe entera en la otra */
export function samePlace(a: PlaceKey, b: PlaceKey): boolean {
  if (a.airport && b.airport) return a.airport === b.airport
  const [small, big] = a.words.size <= b.words.size ? [a.words, b.words] : [b.words, a.words]
  if (small.size === 0 || (small.size === 1 && big.size > 1)) return false
  for (const word of small) if (!big.has(word)) return false
  return true
}

function keyOf(visit: ClientVisit): VisitKey | null {
  const names: string[][] = []
  for (const text of [visit.name, visit.otherName]) {
    const name = nameWords(text)
    if (nameAnchors(name).length === 0) continue
    if (!names.some(other => other.join(' ') === name.join(' '))) names.push(name)
  }
  if (names.length === 0) return null
  const places = visit.places.map(placeKey).filter((key): key is PlaceKey => key !== null)
  // Sin la dirección, solo con nombre y apellido se reconoce al cliente
  if (places.length === 0 && !names.some(isFullName)) return null
  return { visit, names, places, number: visit.jobNumber?.trim().toLowerCase() || null }
}

/** Las palabras con que se busca a un cliente: las de todos sus nombres */
const anchorsOf = (key: VisitKey) => [...new Set(key.names.flatMap(nameAnchors))]

/** Tiene nombre y apellido, o un nombre y la dirección: puede ser de un cliente que repites */
export function canRepeat(visit: ClientVisit): boolean {
  return keyOf(visit) !== null
}

function sameClient(a: VisitKey, b: VisitKey): boolean {
  if (a.names.some(x => b.names.some(y => sameFullName(x, y)))) return true
  // Un nombre que se le parece (una inicial, uno solo) necesita además la misma dirección
  return a.names.some(x => b.names.some(y => sameName(x, y))) && a.places.some(p => b.places.some(q => samePlace(p, q)))
}

/** Fue antes (a la misma hora, el orden de siempre) */
const before = (a: ClientVisit, b: ClientVisit) => a.at < b.at || (a.at === b.at && a.id < b.id)

const bucketOf = (companyId: string | null, word: string) => `${companyId ?? ''}\u0000${word}`

const cents = (value: number) => Math.round(value * 100) / 100

/** Una propina que cuenta: la que anotaste, mayor que 0 */
export const tipOf = (visit: Pick<ClientVisit, 'tip'>): number => (Number.isFinite(visit.tip) && (visit.tip ?? 0) > 0 ? cents(visit.tip ?? 0) : 0)

/** El mismo viaje como trabajo y como próximo: se queda el trabajo, que trae la propina */
const rankOf = (visit: ClientVisit) => (visit.source === 'upcoming' ? 1 : 0)

/** De dos registros del mismo viaje, el que se queda: el trabajo antes que el próximo y, entre iguales, el que trae la propina */
const keeps = (a: ClientVisit, b: ClientVisit) => rankOf(a) < rankOf(b) || (rankOf(a) === rankOf(b) && tipOf(a) > tipOf(b))

/** El más reciente primero (a la misma hora, el orden de siempre al revés) */
const newestFirst = (a: ClientVisit, b: ClientVisit) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)

/**
 * Por cada trabajo, los viajes de antes con ese mismo cliente en su misma
 * compañía, el más reciente primero (solo los que ya lo llevaste). `history`
 * puede traer los mismos trabajos de `targets`: uno no se cuenta a sí mismo, y
 * el mismo número de trabajo es un solo viaje.
 */
export function earlierMatches(targets: readonly ClientVisit[], history: readonly ClientVisit[]): Map<string, ClientVisit[]> {
  // Por compañía y por la primera o la última palabra del nombre: el mismo nombre comparte una de ellas
  const buckets = new Map<string, VisitKey[]>()
  for (const visit of history) {
    const key = keyOf(visit)
    if (!key) continue
    for (const word of anchorsOf(key)) {
      const bucket = bucketOf(visit.companyId, word)
      const list = buckets.get(bucket)
      if (list) list.push(key)
      else buckets.set(bucket, [key])
    }
  }
  const matches = new Map<string, ClientVisit[]>()
  for (const target of targets) {
    const key = keyOf(target)
    if (!key) continue
    const seen = new Set<string>()
    const loose: ClientVisit[] = []
    const byNumber = new Map<string, ClientVisit>()
    for (const word of anchorsOf(key)) {
      for (const other of buckets.get(bucketOf(target.companyId, word)) ?? []) {
        const { visit } = other
        if (seen.has(visit.id)) continue
        seen.add(visit.id)
        if (visit.id === target.id || !before(visit, target)) continue
        // El mismo número que este trabajo es este mismo viaje
        if (other.number && other.number === key.number) continue
        if (!sameClient(key, other)) continue
        if (!other.number) {
          loose.push(visit)
          continue
        }
        const held = byNumber.get(other.number)
        if (!held || keeps(visit, held)) byNumber.set(other.number, visit)
      }
    }
    const visits = [...loose, ...byNumber.values()].sort(newestFirst)
    if (visits.length > 0) matches.set(target.id, visits)
  }
  return matches
}

/** Cuántas veces lo llevaste antes, en cuántas te dio propina y cuánto */
export function summarizeVisits(visits: readonly ClientVisit[]): RepeatSummary {
  let tips = 0
  let tipTotal = 0
  for (const visit of visits) {
    const tip = tipOf(visit)
    if (tip <= 0) continue
    tips++
    tipTotal += tip
  }
  return { repeats: visits.length, tips, tipTotal: cents(tipTotal) }
}

/** Por cada trabajo, lo que dice su tarjeta (solo los que ya lo llevaste) */
export function repeatSummaries(targets: readonly ClientVisit[], history: readonly ClientVisit[]): Map<string, RepeatSummary> {
  const summaries = new Map<string, RepeatSummary>()
  for (const [id, visits] of earlierMatches(targets, history)) summaries.set(id, summarizeVisits(visits))
  return summaries
}

/**
 * Por cada trabajo, cuántas veces llevaste antes a ese cliente en su misma
 * compañía (solo los que ya lo llevaste).
 */
export function earlierVisits(targets: readonly ClientVisit[], history: readonly ClientVisit[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const [id, visits] of earlierMatches(targets, history)) counts.set(id, visits.length)
  return counts
}
