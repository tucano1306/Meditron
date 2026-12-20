// Las fallas de un reporte de pago: lo que la compañía pagó en un trabajo
// frente a lo acordado con ella (la hora, las horas garantizadas, la propina del
// vehículo y el driving time de tu nota), con la cuenta de cuánto falta en cada
// cosa. Sin Prisma: lo comparten el servidor y la app.

import { paidByPart, round2, SAME_MONEY, sumParts, type PaidPart, type PartValue } from './job-pay'
import { driveTimeInNote, gratuityOf, vehicleKind, type VehicleGratuity } from './pay-guide'
import { vehicleLabel } from './payment-jobs'
import { formatDecimalHours, formatHoursHM, formatWorked } from './display'

/** Lo que la app sabe comprobar sola */
export const FAULT_KINDS = ['rate', 'minimum', 'gratuity', 'drive', 'hours'] as const
/** `other`: algo que la app no ve y que escribes tú al pedir la revisión */
export type FaultKind = (typeof FAULT_KINDS)[number] | 'other'

/** Horas, tarifa y monto de lo pagado o de lo acordado (null: no aplica) */
export type FaultValue = { [K in keyof PartValue]: PartValue[K] | null }

export interface PayFault {
  kind: FaultKind
  /** Qué está mal: "Hora", "Propina · Mini Bus" */
  name: string
  /** Lo que pagaron y lo acordado, con su cuenta */
  paid: string
  due: string
  /** Lo mismo en números (el correo a la compañía va en inglés) */
  paidValue: FaultValue
  dueValue: FaultValue
  missing: number
  /** false: la app no está segura, hay que mirarlo antes de pedir nada */
  sure: boolean
  /** Por qué hay que mirarlo */
  why: string | null
  /** En `other`: lo que escribiste, ya en inglés */
  detail?: string
}

/** Driving time que la hoja paga ese día en otro trabajo que no lo tiene anotado: puede ser el de este */
export interface DriveElsewhere {
  conf: string
  amount: number
}

export interface FaultInput {
  /** La hora acordada ese día */
  rate: number
  gratuities: readonly VehicleGratuity[]
  /** Horas que garantiza en cada trabajo (null: paga solo lo trabajado) */
  minHours: number | null
  vehicle: string | null
  note: string | null
  /** Horas de driving time anotadas en el trabajo */
  driveHours: number
  /** Segundos pagados según tu registro */
  seconds: number | null
  parts: readonly PaidPart[]
  driveElsewhere: DriveElsewhere | null
}

const usd = (value: number) => `$${value.toFixed(2)}`
/** Tiempo para comparar: "5h 26m" (5.43 h se lee como 5:43) */
const hoursText = formatHoursHM
const inHours = (hours: number): FaultValue => ({ hours, rate: null, amount: null })
const inMoney = (amount: number): FaultValue => ({ hours: null, rate: null, amount })
const atRate = (hours: number, rate: number): FaultValue => ({ hours, rate, amount: round2(hours * rate) })
/** Una cuenta: el decimal con el que se multiplica y sus minutos al lado */
const product = (hours: number, rate: number) => `${formatDecimalHours(hours)} a ${usd(rate)} = ${usd(round2(hours * rate))}`

/** Lo que se lee cuando no pagaron nada de algo acordado */
const UNPAID = { gratuity: 'No la pagaron', drive: 'No lo pagaron' }
export const isUnpaid = ({ paid }: PayFault): boolean => Object.values(UNPAID).includes(paid)
/** "Pagaron: 5.00 h a $25.00 = $125.00" o "No lo pagaron" */
export const paidLine = (fault: PayFault): string => (isUnpaid(fault) ? fault.paid : `Pagaron: ${fault.paid}`)

/** Hasta un cuarto de hora: la compañía redondea las horas */
export const ROUNDING_HOURS = 0.2501

function rateFault(paid: PartValue | undefined, rate: number): PayFault | null {
  if (!paid?.hours || rate <= 0) return null
  const paidRate = paid.rate ?? round2(paid.amount / paid.hours)
  if (paidRate >= rate - SAME_MONEY) return null
  return {
    kind: 'rate', name: 'Precio de la hora', paid: product(paid.hours, paidRate), due: product(paid.hours, rate),
    paidValue: { hours: paid.hours, rate: paidRate, amount: paid.amount }, dueValue: atRate(paid.hours, rate),
    missing: round2(round2(paid.hours * rate) - paid.amount), sure: true, why: null,
  }
}

/** "5" o "4.5": las horas garantizadas, como se dicen */
export const minimumName = (minHours: number) => `Garantía de ${round2(minHours)} horas`

function minimumFault(paid: PartValue | undefined, overtime: PartValue | undefined, { minHours, rate }: FaultInput): PayFault | null {
  const hours = round2((paid?.hours ?? 0) + (overtime?.hours ?? 0))
  if (!minHours || hours <= 0 || hours >= minHours - SAME_MONEY) return null
  return {
    kind: 'minimum', name: minimumName(minHours), paid: hoursText(hours), due: hoursText(minHours), paidValue: inHours(hours), dueValue: inHours(minHours),
    missing: round2((minHours - hours) * rate), sure: true, why: null,
  }
}

function gratuityFault(paid: PartValue | undefined, { gratuities, vehicle }: FaultInput): PayFault | null {
  const due = gratuityOf(gratuities, vehicle)
  const amount = paid?.amount ?? 0
  if (due === null || amount >= due - SAME_MONEY) return null
  // Pagaron justo la de otro vehículo: puede que el anotado no sea el que llevaste
  const other = gratuities.find(item => vehicleKind(item.vehicle) !== vehicleKind(vehicle) && Math.abs(item.amount - amount) < SAME_MONEY)
  return {
    kind: 'gratuity', name: `Propina · ${vehicleLabel(vehicle) ?? ''}`, paid: amount > 0 ? usd(amount) : UNPAID.gratuity, due: usd(due),
    paidValue: inMoney(amount), dueValue: inMoney(due),
    missing: round2(due - amount), sure: !other, why: other ? `Es la propina de ${vehicleLabel(other.vehicle) ?? other.vehicle}: comprueba qué vehículo llevaste` : null,
  }
}

function driveFault(paid: PartValue | undefined, { note, driveHours, rate, driveElsewhere }: FaultInput): PayFault | null {
  const noted = driveTimeInNote(note)?.hours ?? null
  const hours = noted ?? driveHours
  const due = round2(hours * rate)
  const amount = paid?.amount ?? 0
  // La compañía pone a veces el driving time del día en otro de sus trabajos
  if (hours <= 0 || amount + (driveElsewhere?.amount ?? 0) >= due - SAME_MONEY) return null
  let why: string | null = null
  if (driveElsewhere) why = `Ese día te pagaron ${usd(driveElsewhere.amount)} de driving time en el ${driveElsewhere.conf}`
  else if (noted !== null && driveHours > 0 && Math.abs(noted - driveHours) >= SAME_MONEY) why = `Tu nota dice ${hoursText(noted)} y en el trabajo tienes ${hoursText(driveHours)}`
  return {
    kind: 'drive', name: 'Driving time', paid: amount > 0 ? usd(amount) : UNPAID.drive, due: product(hours, rate),
    paidValue: inMoney(amount), dueValue: atRate(hours, rate), missing: round2(due - amount),
    sure: why === null, why,
  }
}

function hoursFault(paid: PartValue | undefined, overtime: PartValue | undefined, { seconds, rate, minHours }: FaultInput): PayFault | null {
  // Las horas exactas del reloj: 5h 26m son 5.4333 h y a $30 dan $163.00 (con 5.43, $162.90)
  const worked = (seconds ?? 0) / 3600
  const hours = round2((paid?.hours ?? 0) + (overtime?.hours ?? 0))
  // Hasta las horas garantizadas ya lo cuenta la falla de la garantía
  const counted = Math.max(hours, minHours ?? 0)
  if (hours <= 0 || round2(worked) - counted <= ROUNDING_HOURS) return null
  return {
    kind: 'hours', name: 'Horas', paid: hoursText(hours), due: formatWorked(seconds ?? 0), paidValue: inHours(hours), dueValue: { ...inHours(worked), seconds: seconds ?? 0 },
    missing: round2((worked - counted) * rate),
    sure: false, why: 'Sale de tu registro: comprueba tu hora de inicio y de fin',
  }
}

/** Lo que no cumple lo acordado en un trabajo, de lo más claro a lo que hay que mirar */
export function payFaults(input: FaultInput): PayFault[] {
  if (input.parts.length === 0 || sumParts(input.parts) <= 0) return []
  const paid = paidByPart(input.parts)
  return [
    rateFault(paid.hours, input.rate),
    minimumFault(paid.hours, paid.overtime, input),
    gratuityFault(paid.gratuity, input),
    driveFault(paid.drive, input),
    hoursFault(paid.hours, paid.overtime, input),
  ].filter((fault): fault is PayFault => fault !== null)
}

/** Lo que falta en las fallas seguras */
export function sureMissing(faults: readonly PayFault[]): number {
  return round2(faults.filter(fault => fault.sure).reduce((sum, fault) => sum + fault.missing, 0))
}

/** "Precio de la hora: pagaron 5.00 h a $25.00 = $125.00 y son 5.00 h a $30.00 = $150.00 (faltan $25.00)" */
export function faultText(fault: PayFault): string {
  const { name, paid, due, missing } = fault
  const what = isUnpaid(fault) ? `${paid.charAt(0).toLowerCase()}${paid.slice(1)}` : `pagaron ${paid}`
  return `${name}: ${what} y son ${due} (faltan ${usd(missing)})`
}
