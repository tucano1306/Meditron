// Un trabajo Por Hora con lo acordado con su compañía ya puesto y, si se abre
// desde la revisión del reporte, con lo que dice su hoja. Es lo que se ve en la
// tarjeta del trabajo, igual que en la revisión. Sin Prisma: lo comparten el
// servidor y la app.

import { overtimeRulesOf, rateOf, ruleFor, type Company } from './companies'
import { entryTotal, extrasPay, readPaidParts, round2, SAME_MONEY, sumParts, type JobPayLike } from './job-pay'
import { extrasOf, gratuityOf, guideOf, type PayExtraParts } from './pay-guide'
import { expectedJob, filledJob, hourlyParts, unreadAmount, type AgreedJob, type ReportTrip } from './payroll-report'

/** Lo que dice la hoja del reporte de un trabajo */
export interface SheetPay extends Pick<ReportTrip, 'vehicle' | 'lines' | 'printedTotal'> {
  /** El driving time de su nota lo paga la hoja en otro trabajo */
  driveMoved: boolean
  /** Su propina en cash es la que paga la hoja (null: sin contestar) */
  sameTip: boolean | null
  /** Las líneas suman el Trip Total y no hay dudas por mirar: sus montos se pueden usar */
  trusted: boolean
}

/** Lo acordado con la compañía que vale ese día, para un trabajo con ese vehículo */
export function agreementOf(company: Company | null, dateKey: string, vehicle: string | null | undefined): Pick<AgreedJob, 'rate' | 'vehicleRates' | 'overtime' | 'guided' | 'gratuities' | 'minHours'> {
  const rule = company ? ruleFor(company, dateKey) : null
  const vehicles = rule !== null && company?.trackVehicle === true
  const guide = guideOf(company, dateKey, vehicle)
  return {
    rate: rule ? rateOf(rule, vehicles ? vehicle : null) : 0,
    vehicleRates: vehicles ? rule.vehicleRates ?? [] : [],
    overtime: rule !== null && overtimeRulesOf(rule) !== null,
    guided: guide !== null,
    gratuities: guide?.gratuities ?? [],
    minHours: guide?.minHours ?? null,
  }
}

interface PayableEntry extends JobPayLike {
  date: string
  endTime: string | null
  vehicle?: string | null
  observation?: string | null
  tip?: number | null
  reconciledAt?: string | null
}

const textOf = (value: string | null | undefined) => value?.trim() || null

/** Lo que paga la hoja de propina de la compañía */
export const sheetGratuity = (sheet: Pick<SheetPay, 'lines'>): number =>
  sumParts(hourlyParts(sheet.lines).filter(part => part.part === 'gratuity'))

/**
 * La propina en cash que seguramente es la que paga la compañía, del mismo
 * monto: sumar las dos la contaría dos veces. null: no hay duda.
 */
export function cashTipToAsk(entry: PayableEntry, vehicle: string | null, company: Company | null, sheet: SheetPay | null): number | null {
  const tip = entry.tip ?? 0
  const noted = entry.gratuity ?? 0
  if (tip <= 0 || (noted > 0 && (entry.reconciledAt || !sheet))) return null
  if (!sheet && entry.reconciledAt) return null
  const paid = sheet ? sheetGratuity(sheet) : gratuityOf(agreementOf(company, entry.date.slice(0, 10), vehicle).gratuities, vehicle) ?? 0
  return Math.abs(tip - paid) < SAME_MONEY ? tip : null
}

/**
 * Las partes y el total del trabajo con lo que le falta de lo acordado. Solo se
 * completa uno que la app no haya calculado antes: lo que borraste a propósito
 * no vuelve a salir. La propina que puede ser la de cash espera tu respuesta.
 */
export function filledPay(entry: PayableEntry, company: Company | null, sheet: SheetPay | null): { extras: PayExtraParts; total: number } {
  const agreement = agreementOf(company, entry.date.slice(0, 10), entry.vehicle)
  const stored = { extras: extrasOf(entry), total: round2(entryTotal(entry, agreement.rate)) }
  if (!entry.endTime || !company || (!sheet && stored.extras.guaranteePay !== null)) return stored
  const job: AgreedJob = {
    ...entry, ...agreement, vehicle: textOf(entry.vehicle), note: textOf(entry.observation),
    reconciled: Boolean(entry.reconciledAt) && (!sheet || readPaidParts(entry.paidLines) !== null),
  }
  const filled = sheet?.trusted
    ? filledJob(job, sheet, sheet.driveMoved)
    : expectedJob(job, { vehicle: sheet?.vehicle ?? null }, sheet?.driveMoved ?? false)
  const extras = extrasOf(filled)
  const total = round2(entryTotal(filled, filled.rate))
  const added = round2(extras.gratuity - stored.extras.gratuity)
  const waits = added > 0 && (sheet?.sameTip ?? null) === null && cashTipToAsk(entry, filled.vehicle, company, sheet) !== null
  return waits ? { extras: { ...extras, gratuity: stored.extras.gratuity }, total: round2(total - added) } : { extras, total }
}

/** Lo que le falta sumar de lo acordado, por partes; null si no le falta nada */
export function missingPay(entry: PayableEntry, filled: PayExtraParts): PayExtraParts | null {
  const stored = extrasOf(entry)
  if (extrasPay(filled) - extrasPay(stored) < SAME_MONEY) return null
  return {
    driveHours: 0,
    drivePay: round2(filled.drivePay - stored.drivePay),
    gratuity: round2(filled.gratuity - stored.gratuity),
    guaranteePay: round2((filled.guaranteePay ?? 0) - (stored.guaranteePay ?? 0)),
  }
}

/** Lo que se lee de la hoja en la tarjeta: cada parte si sus líneas suman y, si no, solo su total */
export function sheetAmounts(sheet: SheetPay) {
  const complete = unreadAmount(sheet) === null
  const parts = hourlyParts(sheet.lines)
  return { complete, parts, total: complete ? sumParts(parts) : sheet.printedTotal ?? 0 }
}
