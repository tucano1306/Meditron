// Compañías que pagan un porcentaje de cada viaje (despachos de limusinas y
// similares). La compañía manda el trabajo con su tarifa por líneas (Flat Rate,
// Std Grat, Fuel Surcharge, Tolls...) y paga a cada quien un porcentaje de cada
// línea: al chofer de la compañía, o al dueño del vehículo (que a su vez le paga
// a su chofer). Lo comparten el servidor y la app.

/**
 * driver: chofer de la compañía · owner: dueño del vehículo (con o sin chofer) ·
 * hired: chofer que maneja el vehículo de un dueño y cobra su % del dueño
 */
export type FareRole = 'driver' | 'owner' | 'hired'
/** Tus porcentajes guardados de cada caso */
export type RolePlans = Partial<Record<FareRole, PlanLine[]>>
/** De quién es un reporte de pago: tuyo o del chofer que te maneja el vehículo */
export type PayrollTarget = 'me' | 'driver'

export const FARE_ROLES: readonly { value: FareRole; label: string; help: string }[] = [
  { value: 'driver', label: 'Soy chofer de la compañía', help: 'Manejas un vehículo de ellos y te pagan un porcentaje de cada viaje' },
  { value: 'owner', label: 'El vehículo es mío', help: 'La compañía te paga a ti cada viaje; si tienes chofer, tú le pagas a él' },
  { value: 'hired', label: 'Manejo el vehículo de un dueño', help: 'El dueño del vehículo te paga un porcentaje de cada viaje que haces' },
]

/** Tu caso en pocas palabras */
export const FARE_ROLE_SHORT: Readonly<Record<FareRole, string>> = {
  driver: 'Chofer',
  owner: 'Dueño del vehículo',
  hired: 'Chofer de un dueño',
}

export function isFareRole(value: unknown): value is FareRole {
  return value === 'driver' || value === 'owner' || value === 'hired'
}

export function isPayrollTarget(value: unknown): value is PayrollTarget {
  return value === 'me' || value === 'driver'
}

/** Una línea de la tarifa del viaje (lo que la compañía le cobra al cliente) */
export interface FareCharge {
  label: string
  amount: number
}

/** Qué porcentaje de una línea de la tarifa te toca */
export interface PlanLine {
  label: string
  percent: number
}

/** Una línea del reporte de pago de la compañía */
export interface PaidLine {
  label: string
  percent: number | null
  amount: number
}

/** Cómo paga una compañía de porcentaje (en la configuración de la compañía) */
export interface FareSettings {
  role: FareRole
  /** Dueño del vehículo con un chofer al que le paga (se guarda al cambiar de caso; solo cuenta siendo dueño) */
  hasDriver: boolean
  /** Tus porcentajes (los del caso actual) */
  plan: PlanLine[]
  /** Tus porcentajes de cada caso, para no mezclarlos al cambiar de caso */
  rolePlans: RolePlans
  /** Los de tu chofer (solo si hasDriver) */
  driverPlan: PlanLine[]
  /**
   * Dueño con chofer o chofer de un dueño: la compañía le paga al chofer directo
   * todo menos la tarifa base (propina, gasolina, peajes...) y el dueño solo su
   * % de la tarifa base. false: el dueño le paga al chofer todo lo suyo.
   */
  companyPaysExtras: boolean
  /**
   * Parking garantizado: lo mínimo que te paga la compañía por el parking de
   * cada viaje con parking (si pagaste más, te paga lo que pagaste). Es el
   * «Parking fijo por trabajo» de la compañía: viene con ella, no se guarda aquí.
   */
  parkingFloor?: number | null
}

/** La tarifa y el pago de un trabajo, como los ve la app */
export interface JobFareInfo {
  charges: FareCharge[]
  chargesTotal: number
  expectedPay: number | null
  expectedDriverPay: number | null
  byDriver: boolean
  passenger: string | null
  requirements: string | null
  serviceType: string | null
  account: string | null
  billing: string | null
  collect: boolean | null
  paidLines: PaidLine[] | null
  paidTotal: number | null
  reconciledAt: string | null
  driverPaidLines: PaidLine[] | null
  driverPaidTotal: number | null
  driverReconciledAt: string | null
  /**
   * Tolls, parking y misceláneos dentro de tu pago: lo que te pagan por ellos
   * (el parking, con el garantizado si el pago guardado ya lo trae)
   */
  refunds: Record<FareExtraKey, number>
}

export const FARE_LIMITS = {
  /** Líneas de una tarifa, de un reporte o de los porcentajes */
  lines: 25,
  label: 40,
  amount: 100_000,
  text: 300,
  /** Capturas o fotos que se leen juntas */
  images: 3,
  /** Fotos del reporte de pago de una vez (una por trabajo) */
  reportPhotos: 40,
  /** Trabajos de un reporte de pago que se guardan de una vez */
  payrollItems: 60,
} as const

// Porcentajes del Flat Rate de cada viaje: todo sale de él (tu parte, la
// propina incluida en la tarifa, la gasolina...) y no pasa de 100%. Tolls,
// parking y misceláneos no: son el % de lo que pagaste (te los devuelven).
// Son un punto de partida: cada quien los cambia, y la app propone los del
// primer reporte de pago que se suba.
export const DEFAULT_DRIVER_PLAN: readonly PlanLine[] = [
  { label: 'Flat Rate', percent: 30 },
  { label: 'Std Grat', percent: 20 },
  { label: 'Fuel Surcharge', percent: 5 },
  { label: 'TMP Fuel Surcharge', percent: 5 },
  { label: 'Tolls', percent: 100 },
  { label: 'Parking', percent: 100 },
]

export const DEFAULT_OWNER_PLAN: readonly PlanLine[] = [
  { label: 'Flat Rate', percent: 70 },
  { label: 'Std Grat', percent: 20 },
  { label: 'Fuel Surcharge', percent: 10 },
  { label: 'Tolls', percent: 100 },
  { label: 'Parking', percent: 100 },
]

/** El chofer de un dueño cobra como el de la compañía: los mismos % del Flat Rate */
export function defaultPlan(role: FareRole): PlanLine[] {
  return (role === 'owner' ? DEFAULT_OWNER_PLAN : DEFAULT_DRIVER_PLAN).map(line => ({ ...line }))
}

export function defaultFareSettings(role: FareRole = 'driver'): FareSettings {
  const plan = defaultPlan(role)
  return { role, hasDriver: false, plan, rolePlans: { [role]: plan }, driverPlan: defaultPlan('driver'), companyPaysExtras: true }
}

/**
 * Cambiar de caso: los % del caso que se deja quedan guardados y se usan los
 * que ya tenía el nuevo caso (o los comunes si nunca los tuvo). No se mezclan.
 */
export function switchFareRole(settings: FareSettings, role: FareRole): FareSettings {
  if (role === settings.role) return settings
  const rolePlans: RolePlans = { ...settings.rolePlans, [settings.role]: settings.plan }
  const plan = rolePlans[role] ?? defaultPlan(role)
  return { ...settings, role, plan, rolePlans: { ...rolePlans, [role]: plan } }
}

export const round2 = (value: number): number => Math.round(value * 100) / 100

/** Número del trabajo: "#263249" → "263249" (letras, números y guiones); null si no queda nada */
export function cleanJobNumber(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const number = value.replaceAll(/[^A-Za-z0-9-]+/g, '').slice(0, 30)
  return number || null
}

/** "STC - Flat Rate" y "stc flat rate" son la misma línea */
export function chargeKey(label: string): string {
  return label.normalize('NFD').replaceAll(/[̀-ͯ]/g, '').toLowerCase().replaceAll(/[^a-z0-9]+/g, '')
}

export function sumAmounts(lines: readonly { amount: number }[]): number {
  return round2(lines.reduce((sum, line) => sum + line.amount, 0))
}

/** Una parte de lo que te toca: un % del Flat Rate, o de un toll, parking o misceláneo */
export interface ShareLine {
  label: string
  /** De cuánto sale: el Flat Rate del viaje, o el monto de ese gasto */
  amount: number
  percent: number
  share: number
  /** Sale del Flat Rate (si no, es de su propio monto: los Extra Stops o un gasto que te devuelven) */
  fromBase: boolean
  /**
   * Parking garantizado: pagaste menos que el mínimo de la compañía y te toca
   * el mínimo (`amount` es lo que pagaste; `share`, el mínimo). Si el viaje
   * tiene varias líneas de parking, van juntas en esta.
   */
  floor?: number
}

export interface ShareResult {
  total: number
  /** El Flat Rate del viaje (la tarifa base) */
  base: number
  /** Cuánto del Flat Rate te toca en total (la suma de tus %) */
  basePercent: number
  lines: ShareLine[]
}

// ── Gastos del viaje (tolls, parking, misceláneos) ───────────────────────────

/** Gasto del viaje que la compañía devuelve: en la tarifa es una línea propia */
export type FareExtraKey = 'tolls' | 'parking' | 'misc'

/** Cómo sale cada gasto en la tarifa (el primero es el nombre con que se guarda) */
const FARE_EXTRA_LABELS: Readonly<Record<FareExtraKey, readonly string[]>> = {
  tolls: ['Tolls', 'Toll'],
  parking: ['Parking'],
  misc: ['Miscellaneous', 'Misc'],
}

const FARE_EXTRA_BY_KEY = new Map(
  (Object.entries(FARE_EXTRA_LABELS) as [FareExtraKey, readonly string[]][]).flatMap(([extra, labels]) => labels.map(label => [chargeKey(label), extra] as const))
)

/** El gasto del viaje que es una línea de la tarifa, o null */
export function fareExtraOf(label: string): FareExtraKey | null {
  return FARE_EXTRA_BY_KEY.get(chargeKey(label)) ?? null
}

/** Lo que suma cada gasto del viaje en una tarifa */
export function fareExtras(charges: readonly FareCharge[]): Record<FareExtraKey, number> {
  const totals: Record<FareExtraKey, number> = { tolls: 0, parking: 0, misc: 0 }
  for (const charge of charges) {
    const extra = fareExtraOf(charge.label)
    if (extra) totals[extra] = round2(totals[extra] + charge.amount)
  }
  return totals
}

/** La tarifa con estos gastos del viaje (los de antes se reemplazan; los de $0 se quitan) */
export function withFareExtras(charges: readonly FareCharge[], extras: Readonly<Record<FareExtraKey, number>>): FareCharge[] {
  const next = charges.filter(charge => fareExtraOf(charge.label) === null)
  for (const [extra, labels] of Object.entries(FARE_EXTRA_LABELS) as [FareExtraKey, readonly string[]][]) {
    if (extras[extra] > 0) next.push({ label: labels[0], amount: round2(extras[extra]) })
  }
  return next
}

/**
 * Tolls, parking y misceláneos que vienen dentro de tu pago: los pagas tú y la
 * compañía te los devuelve. Con el reporte de pago es lo que pagaron en esas
 * líneas; si no, tu % de ellas en la tarifa (el parking, con `parkingFloor`:
 * el garantizado si pagaste menos).
 */
export function fareRefunds(
  charges: readonly FareCharge[],
  paidLines: readonly PaidLine[] | null,
  plan: readonly PlanLine[],
  parkingFloor?: number | null,
): Record<FareExtraKey, number> {
  const totals: Record<FareExtraKey, number> = { tolls: 0, parking: 0, misc: 0 }
  const lines = paidLines ?? applyPlan(charges.filter(charge => fareExtraOf(charge.label) !== null), plan, parkingFloor).lines.map(line => ({ label: line.label, amount: line.share }))
  for (const line of lines) {
    const extra = fareExtraOf(line.label)
    if (extra) totals[extra] = round2(totals[extra] + line.amount)
  }
  return totals
}

// ── Extra Stops (paradas de más) ─────────────────────────────────────────────

/**
 * Extra Stops del viaje: solo algunos viajes los tienen. En el reporte de pago
 * salen con los Base Charges y su propio %: te toca ese % de lo que cobraron
 * por las paradas (el de tu Flat Rate si no tienes la línea "Extra Stops" en tus
 * porcentajes). No es un gasto que te devuelven ni se suma al Flat Rate.
 */
const STOP_CHARGE = /^(paradas?(extras?|adicionales?)?|(extra|additional)?stops?(charges?|fees?)?)(x?\d+)?$/

export function isStopCharge(label: string): boolean {
  return STOP_CHARGE.test(chargeKey(label))
}

/** El nombre con que se agrega la línea de los Extra Stops (en la tarifa y en tus %) */
export const EXTRA_STOPS_LABEL = 'Extra Stops'

/** La misma clave para "Extra Stop", "Extra Stops" o "Stops" */
const STOPS_KEY = chargeKey(EXTRA_STOPS_LABEL)

/** "Extra Stops" y "Extra Stop" son la misma línea; las demás, por su nombre (tolls, parking y misceláneos, por su gasto) */
export function lineKey(label: string): string {
  return fareExtraOf(label) ?? (isStopCharge(label) ? STOPS_KEY : chargeKey(label))
}

/** Tu % de los Extra Stops: el de su línea en tus % o, si no está, el de tu Flat Rate */
export function stopPercent(plan: readonly PlanLine[]): number {
  const own = plan.find(line => isStopCharge(line.label)) ?? plan.find(line => isBaseCharge(line.label))
  return Math.max(0, own?.percent ?? 0)
}

/** Un % de tus porcentajes que sale del Flat Rate (los de tolls, parking, misceláneos y Extra Stops son de su propio monto) */
function fromFlatRate(label: string): boolean {
  return fareExtraOf(label) === null && !isStopCharge(label)
}

// ── Gasolina que la compañía paga en cada viaje ──────────────────────────────

/** Línea de gasolina de la tarifa o del pago: "Fuel Surcharge", "TMP Fuel Surcharge", "TMP"... */
export function isFuelCharge(label: string): boolean {
  if (fareExtraOf(label) !== null || isBaseCharge(label)) return false
  const key = chargeKey(label)
  return key.includes('fuel') || key.startsWith('tmp')
}

/**
 * Lo que la compañía te paga para la gasolina dentro de tu pago (Fuel Surcharge
 * y TMP Fuel). Con el reporte de pago es lo pagado en esas líneas; si no, tus %
 * de ellas. Se resta del gasto de gasolina.
 */
export function fareFuelBack(charges: readonly FareCharge[], paidLines: readonly PaidLine[] | null, plan: readonly PlanLine[]): number {
  const lines = paidLines ?? applyPlan(charges, plan).lines.map(line => ({ label: line.label, amount: line.share }))
  return round2(lines.reduce((total, line) => total + (isFuelCharge(line.label) ? line.amount : 0), 0))
}

/** El % de un toll, parking o misceláneo que te devuelven (100% si no está en tus porcentajes) */
function extraPercent(label: string, plan: readonly PlanLine[]): number {
  const extra = fareExtraOf(label)
  return plan.find(line => fareExtraOf(line.label) === extra)?.percent ?? 100
}

/** Cuánto del Flat Rate suman unos porcentajes (sin tolls, parking, misceláneos ni Extra Stops) */
export function basePercentOf(plan: readonly PlanLine[]): number {
  return Math.round(plan.reduce((sum, line) => sum + (fromFlatRate(line.label) ? line.percent : 0), 0) * 1000) / 1000
}

/**
 * Parking garantizado: si la compañía paga un mínimo por el parking de cada
 * viaje (`floor`) y te toca menos, te toca el mínimo; si pagaste más, lo que
 * pagaste. Las líneas de parking se juntan en una que guarda lo que pagaste.
 * Sin parking, o si de él no te toca nada, no hay mínimo.
 */
function withParkingFloor(extras: readonly ShareLine[], floor: number | null | undefined): ShareLine[] {
  if (!floor || floor <= 0) return [...extras]
  const parking = extras.filter(line => fareExtraOf(line.label) === 'parking')
  const share = round2(parking.reduce((sum, line) => sum + line.share, 0))
  if (share <= 0 || share >= floor) return [...extras]
  const first = parking[0]
  const joined: ShareLine = { label: first.label, amount: sumAmounts(parking), percent: first.percent, share: round2(floor), fromBase: false, floor: round2(floor) }
  return extras.flatMap(line => {
    if (fareExtraOf(line.label) !== 'parking') return [line]
    return line === first ? [joined] : []
  })
}

/**
 * Lo que te toca de un viaje: cada uno de tus % sale del Flat Rate (tu parte,
 * la propina de la tarifa, la gasolina...), de los Extra Stops (si los hubo)
 * su %, y de los tolls, parking y misceláneos su % (te los devuelven). Las
 * demás líneas de la tarifa (Std Grat, Fuel Surcharge...) ya van dentro del
 * Flat Rate: no se suman aparte. Con `parkingFloor`, el parking garantizado de
 * la compañía (withParkingFloor).
 */
export function applyPlan(charges: readonly FareCharge[], plan: readonly PlanLine[], parkingFloor?: number | null): ShareResult {
  const base = sumAmounts(charges.filter(charge => isBaseCharge(charge.label)))
  const parts: ShareLine[] = base > 0
    ? plan
        .filter(line => fromFlatRate(line.label) && line.percent > 0)
        .map(line => ({ label: line.label, amount: base, percent: line.percent, share: round2(base * line.percent / 100), fromBase: true }))
    : []
  const stopsPercent = stopPercent(plan)
  const stops: ShareLine[] = stopsPercent > 0
    ? charges
        .filter(charge => isStopCharge(charge.label))
        .map(charge => ({ label: charge.label, amount: charge.amount, percent: stopsPercent, share: round2(charge.amount * stopsPercent / 100), fromBase: false }))
    : []
  const extras: ShareLine[] = charges
    .filter(charge => fareExtraOf(charge.label) !== null)
    .map(charge => {
      const percent = extraPercent(charge.label, plan)
      return { label: charge.label, amount: charge.amount, percent, share: round2(charge.amount * percent / 100), fromBase: false }
    })
  // Como en el reporte: los Extra Stops junto al Flat Rate
  const flat = parts.findIndex(line => isBaseCharge(line.label)) + 1
  const lines = [...parts.slice(0, flat), ...stops, ...parts.slice(flat), ...withParkingFloor(extras, parkingFloor)]
  return { total: sumAmounts(lines.map(line => ({ amount: line.share }))), base, basePercent: basePercentOf(plan), lines }
}

/** Lo que pone de más el parking garantizado en lo que te toca de un viaje (0 si no aplica) */
export function parkingTopUp(charges: readonly FareCharge[], plan: readonly PlanLine[], parkingFloor: number | null | undefined): number {
  if (!parkingFloor) return 0
  return round2(applyPlan(charges, plan, parkingFloor).total - applyPlan(charges, plan).total)
}

/**
 * El parking garantizado con que se guardó el pago de un trabajo: `floor` si
 * con él da `stored` (lo guardado ya lo cuenta), o null si no aplica (sin
 * mínimo, sin parking o pagaste más) o si el pago se guardó sin él. Así lo
 * que se muestra y lo que te devuelven salen de lo mismo que se guardó.
 */
export function storedParkingFloor(
  charges: readonly FareCharge[],
  plan: readonly PlanLine[],
  floor: number | null | undefined,
  stored: number | null | undefined,
): number | null {
  if (!floor || floor <= 0 || stored === null || stored === undefined) return null
  if (parkingTopUp(charges, plan, floor) < 0.005) return null
  return Math.abs(stored - applyPlan(charges, plan, floor).total) < 0.005 ? floor : null
}

export interface ChargeShare {
  label: string
  amount: number
  percent: number | null
  share: number | null
  /** Parking garantizado: lo que faltaba para el mínimo de la compañía va en esta línea */
  floor?: number
}

/**
 * Cada línea de la tarifa con lo que te toca de ella (null: ya va dentro del
 * Flat Rate). Con `parkingFloor`, el parking garantizado (en la última línea de parking).
 */
export function chargeShares(charges: readonly FareCharge[], plan: readonly PlanLine[], parkingFloor?: number | null): ChargeShare[] {
  const basePercent = basePercentOf(plan)
  const rows: ChargeShare[] = charges.map(charge => {
    let percent: number | null = null
    if (isBaseCharge(charge.label)) percent = basePercent
    else if (isStopCharge(charge.label)) percent = stopPercent(plan)
    else if (fareExtraOf(charge.label) !== null) percent = extraPercent(charge.label, plan)
    return { label: charge.label, amount: charge.amount, percent, share: percent === null ? null : round2(charge.amount * percent / 100) }
  })
  const parking = rows.filter(row => row.share !== null && fareExtraOf(row.label) === 'parking')
  const share = round2(parking.reduce((sum, row) => sum + (row.share ?? 0), 0))
  if (parkingFloor && parkingFloor > 0 && share > 0 && share < parkingFloor) {
    const last = parking[parking.length - 1]
    last.share = round2((last.share ?? 0) + parkingFloor - share)
    last.floor = round2(parkingFloor)
  }
  return rows
}

/**
 * Lo que te toca (con el parking garantizado de la compañía) y lo que le toca
 * a tu chofer (si él manejó el viaje)
 */
export function fareAmounts(charges: readonly FareCharge[], settings: FareSettings, byDriver: boolean): { expectedPay: number; expectedDriverPay: number | null } {
  return {
    expectedPay: applyPlan(charges, settings.plan, settings.parkingFloor).total,
    expectedDriverPay: byDriver && settings.role === 'owner' && settings.hasDriver ? applyPlan(charges, settings.driverPlan).total : null,
  }
}

// ── Quién le paga al chofer cada parte ───────────────────────────────────────

/** Tarifa base del viaje (las "Base Charges" del reporte: Flat Rate, Hourly Rate...) */
const BASE_CHARGE_KEYS = ['flatrate', 'hourlyrate', 'baserate', 'basefare'] as const

export function isBaseCharge(label: string): boolean {
  const key = chargeKey(label)
  // startsWith: "STC - Flat Rate" es un recargo sobre la tarifa, no la tarifa base
  return BASE_CHARGE_KEYS.some(base => key.startsWith(base))
}

/**
 * Lo que no cuadra entre tus porcentajes y los de tu chofer (la app calcularía
 * mal); null si todo cuadra. Se revisa al guardar la compañía y al aprender
 * los porcentajes de un reporte de pago.
 */
export function fareSettingsProblem(settings: FareSettings): string | null {
  if (!settings.plan.some(line => isBaseCharge(line.label))) return 'Falta tu % del Flat Rate'
  // Todo sale del Flat Rate: no te puede tocar más de 100%
  const mineTotal = basePercentOf(settings.plan)
  if (mineTotal > 100) return `Tus % suman ${percentLabel(mineTotal)} del Flat Rate: no pueden pasar de 100%`
  if (settings.role !== 'owner' || !settings.hasDriver) return null
  if (!settings.driverPlan.some(line => isBaseCharge(line.label))) return 'Falta el % del Flat Rate de tu chofer'
  const driverTotal = basePercentOf(settings.driverPlan)
  if (driverTotal > 100) return `Los % de tu chofer suman ${percentLabel(driverTotal)} del Flat Rate: no pueden pasar de 100%`
  // El dueño le paga al chofer su % de la tarifa base: no puede ser más de lo que recibe
  const mine = new Map(settings.plan.map(line => [chargeKey(line.label), line.percent]))
  for (const line of settings.driverPlan) {
    const own = mine.get(chargeKey(line.label))
    if (isBaseCharge(line.label) && own !== undefined && own >= 0 && line.percent > own) {
      return `A tu chofer le darías más del ${line.label} (${percentLabel(line.percent)}) de lo que te pagan a ti (${percentLabel(own)})`
    }
  }
  return null
}

/** Hay un chofer que cobra del dueño: el dueño con chofer o el chofer de un dueño */
export function hasDriverPay(settings: Pick<FareSettings, 'role' | 'hasDriver'>): boolean {
  return settings.role === 'hired' || (settings.role === 'owner' && settings.hasDriver)
}

export interface DriverPaySplit {
  /** Lo que le paga el dueño del vehículo */
  fromOwner: number
  /** Lo que le paga la compañía directo (propina, gasolina, peajes...) */
  fromCompany: number
}

/**
 * Quién le paga al chofer cada parte de lo suyo (`lines`: lo del chofer por
 * línea). Si la compañía le paga directo lo que no es tarifa base, el dueño
 * solo pone su % del Flat Rate (y de los Extra Stops, que también son tarifa
 * base en el reporte); si no, el dueño le paga todo.
 */
export function splitDriverPay(lines: readonly { label: string; amount: number }[], companyPaysExtras: boolean): DriverPaySplit {
  const total = sumAmounts(lines)
  if (!companyPaysExtras) return { fromOwner: total, fromCompany: 0 }
  const fromOwner = sumAmounts(lines.filter(line => isBaseCharge(line.label) || isStopCharge(line.label)))
  return { fromOwner, fromCompany: round2(total - fromOwner) }
}

/** Lo del chofer en cada parte (su % del Flat Rate, la propina... y los gastos del viaje) */
export function driverShareLines(charges: readonly FareCharge[], plan: readonly PlanLine[]): { label: string; amount: number }[] {
  return applyPlan(charges, plan).lines.map(line => ({ label: line.label, amount: line.share }))
}

export interface PlanChange {
  label: string
  from: number | null
  to: number
}

/**
 * El % que usó un trabajo del reporte de pago en cada línea, como % del Flat
 * Rate: el reporte trae lo pagado de cada línea, y lo pagado entre el Flat
 * Rate del viaje (lo pagado de la tarifa base entre su %) da su % del Flat
 * Rate. Tolls, parking, misceláneos y Extra Stops se quedan con el % de su línea.
 */
function reportPercents(lines: readonly PaidLine[]): { label: string; percent: number }[] {
  const baseLine = lines.find(line => isBaseCharge(line.label) && line.percent !== null && line.percent > 0 && line.amount > 0)
  const base = baseLine?.percent ? baseLine.amount * 100 / baseLine.percent : null
  const found: { label: string; percent: number }[] = []
  for (const line of lines) {
    let percent: number | null = null
    if (!fromFlatRate(line.label)) percent = line.percent
    else if (base) percent = round2(line.amount * 100 / base)
    if (percent !== null && percent >= 0 && percent <= 100) found.push({ label: line.label, percent })
  }
  return found
}

/**
 * Los porcentajes que usa un reporte de pago (cada trabajo con sus líneas)
 * frente a los guardados. Las líneas que no salen en el reporte no cambian. Los
 * Extra Stops se cuentan al final (si no tienen su línea, van con el % del Flat
 * Rate) y solo se guardan aparte si la compañía les paga otro %.
 */
export function learnPlan(plan: readonly PlanLine[], items: readonly (readonly PaidLine[])[]): { plan: PlanLine[]; changes: PlanChange[] } {
  const next = plan.map(line => ({ ...line }))
  const changes: PlanChange[] = []
  const seen = new Set<string>()
  const found = items.flatMap(reportPercents)
  const stops = found.filter(line => isStopCharge(line.label))
  for (const line of found.filter(line => !isStopCharge(line.label))) {
    const key = chargeKey(line.label)
    if (seen.has(key)) continue
    seen.add(key)
    const current = next.find(p => chargeKey(p.label) === key)
    if (!current) {
      next.push({ label: line.label, percent: line.percent })
      changes.push({ label: line.label, from: null, to: line.percent })
    } else if (Math.abs(current.percent - line.percent) >= 0.01) {
      changes.push({ label: current.label, from: current.percent, to: line.percent })
      current.percent = line.percent
    }
  }
  const stop = stops[0]
  if (stop && Math.abs(stopPercent(next) - stop.percent) >= 0.01) {
    const current = next.find(p => isStopCharge(p.label))
    if (current) {
      changes.push({ label: current.label, from: current.percent, to: stop.percent })
      current.percent = stop.percent
    } else {
      next.push({ label: EXTRA_STOPS_LABEL, percent: stop.percent })
      changes.push({ label: EXTRA_STOPS_LABEL, from: null, to: stop.percent })
    }
  }
  return { plan: next, changes }
}

export type FareState =
  | { kind: 'expected'; expected: number }
  | { kind: 'paid'; paid: number; expected: number | null; diff: number }

/** Si ya pagaron el trabajo y si pagaron lo que tocaba (diff < 0: pagaron menos) */
export function fareState(fare: Pick<JobFareInfo, 'expectedPay' | 'paidTotal'>): FareState | null {
  if (fare.paidTotal !== null) {
    const diff = fare.expectedPay === null ? 0 : round2(fare.paidTotal - fare.expectedPay)
    return { kind: 'paid', paid: fare.paidTotal, expected: fare.expectedPay, diff }
  }
  if (fare.expectedPay !== null) return { kind: 'expected', expected: fare.expectedPay }
  return null
}

/** "30%", "12.5%" */
export function percentLabel(percent: number): string {
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0+$/, '')}%`
}
