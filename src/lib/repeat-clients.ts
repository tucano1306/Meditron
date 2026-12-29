// Clientes que repites. Un trabajo es de un cliente repetido cuando OTRO
// trabajo de la MISMA compañía es de ese cliente, por su nombre o por su
// dirección (una u otra). Lo que más cuenta es el nombre del pasajero:
//   - el mismo nombre y apellido (el del pasajero o la descripción del
//     trabajo), con la misma dirección, con otra o sin ninguna; o
//   - un nombre que se le parece (con una inicial, "Ana P.", o uno solo, "Ana")
//     y la misma dirección (la recogida o el destino de uno es la recogida o el
//     destino del otro); o
//   - la misma casa: el número y la calle de la recogida o el destino, aunque
//     el nombre sea otro o no lo diga. No vale en un sitio de todos (un
//     aeropuerto, un hotel, el puerto, una terminal...) ni en una dirección
//     donde ya llevaste a 3 personas distintas o más: ahí solo cuenta el nombre.
// La tarjeta lleva cuántos viajes hiciste con ese cliente, contando el suyo:
// dos viajes son dos estrellas, hasta 5; con más, una estrella y el número
// (RepeatStars). Todas sus tarjetas dicen lo mismo, la del primer viaje también.
// Cuentan los viajes hechos (antes o después) y, para un próximo, él mismo y
// los próximos de antes (la ida cuenta para la vuelta, no al revés).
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
// La casa: el número y las dos palabras de la calle que lo siguen ("100 Calle
// Inventada, Miami Beach" → "100 calle inventada"); si las dos dicen el
// apartamento ("Apt 5"), también tiene que ser el mismo.
//
// Propinas: cada viaje trae la propina que anotaste en él (la que te dio el
// cliente, no la fija de la compañía). El detalle y el historial dicen en
// cuántos de sus viajes te dio propina y cuánto en total; la marca verde de la
// tarjeta de un trabajo es la propina de ESE viaje, y la de un próximo (que
// todavía no tiene) la que te dio en los de antes.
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
  /** Los viajes con ese cliente en su compañía, contando el de la tarjeta (2 o más) */
  readonly trips: number
  /** En cuántos de esos viajes te dio propina (contando el de la tarjeta) */
  readonly tips: number
  /** Cuánto te dio de propina en total en esos viajes */
  readonly tipTotal: number
}

interface PlaceKey {
  /** El código del aeropuerto ("mia"), si es un aeropuerto */
  readonly airport: string | null
  readonly words: ReadonlySet<string>
}

/** La casa de una dirección: el número y la calle, y el apartamento si lo dice */
interface HomeKey {
  readonly street: string
  readonly unit: string | null
}

interface VisitKey {
  readonly visit: ClientVisit
  /** Sus nombres (el del pasajero y el de la descripción, si son distintos), en palabras */
  readonly names: readonly (readonly string[])[]
  readonly places: readonly PlaceKey[]
  /** Las casas de su recogida y su destino (no los sitios de todos) */
  readonly homes: readonly HomeKey[]
  /** Quién es, para contar cuántas personas distintas van a una misma casa */
  readonly person: string | null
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

/** Sitios de todos: ahí llevas a muchos clientes distintos y la dirección sola no dice quién es */
const PUBLIC_WORDS = new Set([
  'airport', 'aeropuerto', 'fbo', 'aviation', 'flight', 'jet', 'jets', 'terminal', 'terminals', 'cruise', 'cruises', 'pier', 'seaport', 'portmiami',
  'hotel', 'hotels', 'resort', 'resorts', 'inn', 'suites', 'motel', 'hostel', 'lodge', 'casino', 'tower', 'towers',
  'marriott', 'hilton', 'hyatt', 'sheraton', 'westin', 'ritz', 'fontainebleau', 'loews', 'intercontinental', 'doubletree', 'radisson', 'wyndham', 'kimpton',
  'station', 'hospital', 'clinic', 'stadium', 'arena', 'convention', 'center', 'centre', 'mall', 'university', 'college', 'school', 'church', 'museum',
  'theater', 'theatre', 'restaurant',
])
/** El puerto: "PORT OF MIAMI", "Port Everglades" (Port St. Lucie es una ciudad) */
const SEAPORT = /\bport (?:of|everglades|canaveral)\b/
/** Lo que sigue es el apartamento o el piso, no la calle */
const UNIT_WORDS = new Set(['apt', 'ste', 'unit', 'ph', 'bldg', 'building', 'floor', 'rm', 'room', 'lot'])
/** El número de la casa: "100", "1015", "12b" (no "8th") */
const HOUSE_NUMBER = /^\d{1,6}[a-z]?$/

/**
 * La casa de una dirección: el número y las dos palabras de la calle que lo
 * siguen, y el apartamento si lo dice. null si no tiene número o es un sitio de
 * todos (aeropuerto, hotel, puerto, terminal...)
 */
export function homeKey(place: string | null | undefined): HomeKey | null {
  if (!place?.trim()) return null
  const text = plain(place)
  if (airportOf(place, text) || SEAPORT.test(text)) return null
  const words = text
    .replace(COUNTRY, '')
    .replace(/['’`]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map(word => SHORT[word] ?? word)
  if (words.some(word => PUBLIC_WORDS.has(word))) return null
  const at = words.findIndex(word => HOUSE_NUMBER.test(word))
  if (at < 0) return null
  const rest = words.slice(at + 1)
  const unitAt = rest.findIndex(word => UNIT_WORDS.has(word))
  const street = (unitAt >= 0 ? rest.slice(0, unitAt) : rest).filter(word => !NOISE.has(word)).slice(0, 2)
  if (street.length < 2 || !street.some(word => /^[a-z]{2,}$/.test(word))) return null
  return { street: [words[at], ...street].join(' '), unit: unitAt >= 0 ? rest[unitAt + 1] ?? null : null }
}

/** La misma casa: el mismo número y calle, y el mismo apartamento si los dos lo dicen */
const sameHome = (a: HomeKey, b: HomeKey) => a.street === b.street && (!a.unit || !b.unit || a.unit === b.unit)

/** Quién es (para contar personas distintas): el nombre y el apellido en cualquier orden, o lo que diga */
function personOf(names: readonly (readonly string[])[]): string | null {
  const name = names[0]
  if (!name) return null
  return isFullName(name) ? [name[0], name[name.length - 1]].sort().join(' ') : name.join(' ')
}

/** Quién es por su nombre, para juntar sus viajes: el nombre y el apellido en cualquier orden (null sin nombre) */
export function nameKey(name: string | null | undefined): string | null {
  const words = nameWords(name)
  return words.length > 0 ? personOf([words]) : null
}

/**
 * Quién es, solo si tiene nombre y apellido enteros (para el rating que se
 * comparte entre choferes): "Prueba, Ana" y "Ana M. Prueba" → "ana prueba".
 * Con un solo nombre o una inicial, null: sería fácil confundir a dos personas.
 */
export function fullNameKey(name: string | null | undefined): string | null {
  const words = nameWords(name)
  return isFullName(words) ? [words[0], words[words.length - 1]].sort().join(' ') : null
}

function keyOf(visit: ClientVisit): VisitKey | null {
  const names: string[][] = []
  for (const text of [visit.name, visit.otherName]) {
    const name = nameWords(text)
    if (nameAnchors(name).length === 0) continue
    if (!names.some(other => other.join(' ') === name.join(' '))) names.push(name)
  }
  const places = visit.places.map(placeKey).filter((key): key is PlaceKey => key !== null)
  const homes: HomeKey[] = []
  for (const home of visit.places.map(homeKey)) {
    if (home && !homes.some(other => other.street === home.street && other.unit === home.unit)) homes.push(home)
  }
  // Con nombre y apellido, con un nombre y la dirección, o con la casa
  const byName = names.some(isFullName) || (names.length > 0 && places.length > 0)
  if (!byName && homes.length === 0) return null
  return { visit, names, places, homes, person: personOf(names), number: visit.jobNumber?.trim().toLowerCase() || null }
}

/** Las palabras con que se busca a un cliente: las de todos sus nombres */
const anchorsOf = (key: VisitKey) => [...new Set(key.names.flatMap(nameAnchors))]

/** Tiene nombre y apellido, un nombre y la dirección, o la dirección de una casa: puede ser de un cliente que repites */
export function canRepeat(visit: ClientVisit): boolean {
  return keyOf(visit) !== null
}

/** El mismo cliente por su nombre: nombre y apellido, o uno que se le parece con la misma dirección */
function sameByName(a: VisitKey, b: VisitKey): boolean {
  if (a.names.some(x => b.names.some(y => sameFullName(x, y)))) return true
  // Un nombre que se le parece (una inicial, uno solo) necesita además la misma dirección
  return a.names.some(x => b.names.some(y => sameName(x, y))) && a.places.some(p => b.places.some(q => samePlace(p, q)))
}

/** Por su nombre o, si no, por la misma casa (que no sea de todos) */
function sameClient(a: VisitKey, b: VisitKey, sharedHome: (street: string) => boolean): boolean {
  if (sameByName(a, b)) return true
  return a.homes.some(h => b.homes.some(k => sameHome(h, k) && !sharedHome(h.street)))
}

/**
 * Si el viaje `other` se reconoció por el nombre de `visit` (y no solo por la
 * casa): el historial dice cuáles son de otro nombre en la misma dirección
 */
export function sameClientName(visit: ClientVisit, other: ClientVisit): boolean {
  const a = keyOf(visit)
  const b = keyOf(other)
  return a !== null && b !== null && sameByName(a, b)
}

/** Fue antes (a la misma hora, el orden de siempre) */
const before = (a: ClientVisit, b: ClientVisit) => a.at < b.at || (a.at === b.at && a.id < b.id)

const bucketOf = (companyId: string | null, word: string) => `${companyId ?? ''}\u0000${word}`
/** La de una casa: aparte de las palabras del nombre */
const homeBucketOf = (companyId: string | null, street: string) => `${companyId ?? ''}\u0001${street}`
/** Una casa donde llevaste a tantas personas distintas es un sitio de todos */
const SHARED_HOME_PEOPLE = 3

const cents = (value: number) => Math.round(value * 100) / 100

/** Una propina que cuenta: la que anotaste, mayor que 0 */
export const tipOf = (visit: Pick<ClientVisit, 'tip'>): number => (Number.isFinite(visit.tip) && (visit.tip ?? 0) > 0 ? cents(visit.tip ?? 0) : 0)

/** El mismo viaje como trabajo y como próximo: se queda el trabajo, que trae la propina */
const rankOf = (visit: ClientVisit) => (visit.source === 'upcoming' ? 1 : 0)

/** De dos registros del mismo viaje, el que se queda: el trabajo antes que el próximo y, entre iguales, el que trae la propina */
const keeps = (a: ClientVisit, b: ClientVisit) => rankOf(a) < rankOf(b) || (rankOf(a) === rankOf(b) && tipOf(a) > tipOf(b))

/** El más reciente primero (a la misma hora, el orden de siempre al revés) */
export const newestFirst = (a: ClientVisit, b: ClientVisit) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)

/**
 * Cuenta para `target`: un viaje hecho, siempre (de antes o de después); un
 * próximo, solo si es de antes que él (la ida cuenta para la vuelta, no al revés)
 */
const countsFor = (visit: ClientVisit, target: ClientVisit) => visit.source !== 'upcoming' || before(visit, target)

/**
 * Por cada trabajo, los OTROS viajes con ese mismo cliente en su misma
 * compañía, el más reciente primero (solo los que tienen alguno): los hechos,
 * de antes o de después, y para un próximo también los próximos de antes.
 * `history` puede traer los mismos trabajos de `targets`: uno no se cuenta a sí
 * mismo, y el mismo número de trabajo es un solo viaje.
 */
export function clientMatches(targets: readonly ClientVisit[], history: readonly ClientVisit[]): Map<string, ClientVisit[]> {
  // Por compañía y por la primera o la última palabra del nombre (el mismo
  // nombre comparte una de ellas), y por compañía y casa
  const buckets = new Map<string, VisitKey[]>()
  const add = (bucket: string, key: VisitKey) => {
    const list = buckets.get(bucket)
    if (list) list.push(key)
    else buckets.set(bucket, [key])
  }
  // Las personas distintas que fueron a cada casa: con muchas, es un sitio de todos
  const people = new Map<string, Set<string>>()
  for (const visit of history) {
    const key = keyOf(visit)
    if (!key) continue
    for (const word of anchorsOf(key)) add(bucketOf(visit.companyId, word), key)
    for (const home of key.homes) {
      const bucket = homeBucketOf(visit.companyId, home.street)
      if (!buckets.get(bucket)?.includes(key)) add(bucket, key)
      if (!key.person) continue
      const seen = people.get(bucket)
      if (seen) seen.add(key.person)
      else people.set(bucket, new Set([key.person]))
    }
  }
  const matches = new Map<string, ClientVisit[]>()
  for (const target of targets) {
    const key = keyOf(target)
    if (!key) continue
    const sharedHome = (street: string) => (people.get(homeBucketOf(target.companyId, street))?.size ?? 0) >= SHARED_HOME_PEOPLE
    const lookups = [
      ...anchorsOf(key).map(word => bucketOf(target.companyId, word)),
      ...key.homes.map(home => homeBucketOf(target.companyId, home.street)),
    ]
    const seen = new Set<string>()
    const loose: ClientVisit[] = []
    const byNumber = new Map<string, ClientVisit>()
    for (const bucket of lookups) {
      for (const other of buckets.get(bucket) ?? []) {
        const { visit } = other
        if (seen.has(visit.id)) continue
        seen.add(visit.id)
        if (visit.id === target.id || !countsFor(visit, target)) continue
        // El mismo número que este trabajo es este mismo viaje
        if (other.number && other.number === key.number) continue
        if (!sameClient(key, other, sharedHome)) continue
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

/**
 * Lo que dice la tarjeta de `target`: sus viajes con ese cliente contando el
 * suyo (`others` son los demás, de clientMatches), en cuántos te dio propina y
 * cuánto en total
 */
export function summarizeTrips(target: ClientVisit, others: readonly ClientVisit[]): RepeatSummary {
  let tips = 0
  let tipTotal = 0
  for (const visit of [target, ...others]) {
    const tip = tipOf(visit)
    if (tip <= 0) continue
    tips++
    tipTotal += tip
  }
  return { trips: others.length + 1, tips, tipTotal: cents(tipTotal) }
}

/** Por cada trabajo, lo que dice su tarjeta (solo los de un cliente que repites: 2 viajes o más) */
export function repeatSummaries(targets: readonly ClientVisit[], history: readonly ClientVisit[]): Map<string, RepeatSummary> {
  const byId = new Map(targets.map(target => [target.id, target]))
  const summaries = new Map<string, RepeatSummary>()
  for (const [id, others] of clientMatches(targets, history)) {
    const target = byId.get(id)
    if (target) summaries.set(id, summarizeTrips(target, others))
  }
  return summaries
}
