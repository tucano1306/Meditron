// El rating del pasajero: al cerrar un trabajo, el chofer dice cómo fue el
// pasajero (Muy bueno, Bueno, Regular o Malo). Los choferes de Larry's lo ven en
// sus trabajos con ese pasajero, con el nombre del chofer que lo dio. Lo que se
// comparte y con quién está en passenger-rating-store.ts. Este archivo sirve en
// el teléfono y en el servidor.

export type RatingLevel = 1 | 2 | 3 | 4

/** De mejor a peor, como salen para elegir */
export const RATING_LEVELS: readonly RatingLevel[] = [4, 3, 2, 1]

const LABELS: Record<RatingLevel, string> = { 4: 'Muy bueno', 3: 'Bueno', 2: 'Regular', 1: 'Malo' }

export const ratingLabel = (level: RatingLevel): string => LABELS[level]

// En inglés va pegado a la etiqueta (data-en): «Regular» es también la gasolina
const LABELS_EN: Record<RatingLevel, string> = { 4: 'Very good', 3: 'Good', 2: 'Fair', 1: 'Bad' }

export const ratingLabelEn = (level: RatingLevel): string => LABELS_EN[level]

export function isRatingLevel(value: unknown): value is RatingLevel {
  return value === 1 || value === 2 || value === 3 || value === 4
}

/** De qué trabajo es el rating: Por Pago o Por Hora */
export type RatingEntryKind = 'payment' | 'hourly'

export const isRatingEntryKind = (value: unknown): value is RatingEntryKind => value === 'payment' || value === 'hourly'

/** El nombre con que los otros choferes ven tus ratings */
export const MAX_DRIVER_NAME = 40

/** "  Pedro   Chofer " → "Pedro Chofer"; null si queda vacío, es muy largo o no es texto */
export function cleanDriverName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  // Sin saltos de línea ni caracteres de control
  const text = value.replaceAll(/[\p{Cc}\p{Cf}]/gu, ' ').replaceAll(/\s+/g, ' ').trim()
  return text.length > 0 && text.length <= MAX_DRIVER_NAME ? text : null
}

/** Un rating que ves: de un chofer (tú incluido, en otro viaje), el más nuevo de cada uno */
export interface DriverRating {
  /** El nombre que el chofer eligió; "Tú" si es tuyo */
  driver: string
  you: boolean
  level: RatingLevel
  /** Cuándo lo dio (ISO) */
  at: string
}

/** Lo que se ve del pasajero de un trabajo (de la app o próximo) */
export interface PassengerRatingView {
  /** El trabajo tiene el nombre y apellido del pasajero: se puede calificar y buscar */
  named: boolean
  /** Tu rating de este mismo trabajo (solo trabajos de la app) */
  mine: RatingLevel | null
  /** Los de los choferes, sin el de este trabajo: el más nuevo primero */
  ratings: DriverRating[]
  /** true: son de los choferes de Larry's · false: solo los tuyos de esa compañía */
  shared: boolean
}

export const NO_RATINGS: PassengerRatingView = { named: false, mine: null, ratings: [], shared: false }

/** Para la lista de un trabajo: hasta cuántos ratings se ven en la tarjeta */
export const CARD_RATINGS = 2
