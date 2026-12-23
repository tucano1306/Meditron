// Servidor de las compañías que pagan un % de cada viaje: validar porcentajes,
// líneas de la tarifa y del reporte de pago, leerlos de la base sin confiar en
// el JSON guardado y recalcular lo que toca cuando cambian los porcentajes.

import type { JobFare, PayCompany as PayCompanyRow, Prisma } from '@prisma/client'
import {
  chargeKey, defaultFareSettings, defaultPlan, FARE_LIMITS, FARE_ROLES, fareAmounts, fareFuelBack, fareRefunds, fareSettingsProblem, isFareRole, round2,
  storedParkingFloor, type FareCharge, type FareExtraKey, type FareSettings, type JobFareInfo, type PaidLine, type PlanLine, type RolePlans,
} from './fare-share'

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

function cleanLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const label = value.replaceAll(/\s+/g, ' ').trim()
  if (!label || label.length > FARE_LIMITS.label) return null
  return label
}

function finiteNumber(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

function percentOf(value: unknown): number | null {
  const n = finiteNumber(value)
  return n !== null && n >= 0 && n <= 100 ? Math.round(n * 1000) / 1000 : null
}

function amountOf(value: unknown): number | null {
  const n = finiteNumber(value)
  return n !== null && Math.abs(n) <= FARE_LIMITS.amount ? round2(n) : null
}

// ── Validar lo que llega del cliente ──────────────────────────────────────────

/** Porcentajes de cada línea: sin repetir líneas, de 0 a 100 */
export function parsePlan(value: unknown, field: string): Result<PlanLine[]> {
  if (!Array.isArray(value)) return { ok: false, error: `${field}: datos inválidos` }
  if (value.length > FARE_LIMITS.lines) return { ok: false, error: `${field}: máximo ${FARE_LIMITS.lines} líneas` }
  const plan: PlanLine[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    const item = raw as Record<string, unknown> | null
    const label = cleanLabel(item?.label)
    if (!label) return { ok: false, error: `${field}: escribe el nombre de cada línea (máximo ${FARE_LIMITS.label} caracteres)` }
    const percent = percentOf(item?.percent)
    if (percent === null) return { ok: false, error: `${field}: el porcentaje de «${label}» debe ser de 0 a 100` }
    const key = chargeKey(label)
    if (!key) return { ok: false, error: `${field}: «${label}» no es un nombre válido` }
    if (seen.has(key)) return { ok: false, error: `${field}: «${label}» está repetida` }
    seen.add(key)
    plan.push({ label, percent })
  }
  return { ok: true, value: plan }
}

/** Tus % de cada caso ({ driver, owner, hired }); se ignora lo que no es un caso o viene vacío */
function parseRolePlans(value: unknown): Result<RolePlans> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'Tus porcentajes: datos inválidos' }
  const plans: RolePlans = {}
  for (const role of FARE_ROLES) {
    const raw = (value as Record<string, unknown>)[role.value]
    if (raw === undefined || raw === null) continue
    const parsed = parsePlan(raw, `Tus porcentajes (${role.label})`)
    if (!parsed.ok) return parsed
    if (parsed.value.length > 0) plans[role.value] = parsed.value
  }
  return { ok: true, value: plans }
}

/** Líneas de la tarifa del viaje (al menos una) */
export function parseCharges(value: unknown): Result<FareCharge[]> {
  if (!Array.isArray(value) || value.length === 0) return { ok: false, error: 'Agrega las líneas de la tarifa del viaje' }
  if (value.length > FARE_LIMITS.lines) return { ok: false, error: `La tarifa puede tener hasta ${FARE_LIMITS.lines} líneas` }
  const charges: FareCharge[] = []
  for (const raw of value) {
    const item = raw as Record<string, unknown> | null
    const label = cleanLabel(item?.label)
    if (!label) return { ok: false, error: 'Escribe el nombre de cada línea de la tarifa' }
    const amount = amountOf(item?.amount)
    if (amount === null) return { ok: false, error: `Revisa el monto de «${label}»` }
    charges.push({ label, amount })
  }
  return { ok: true, value: charges }
}

/** Líneas de un trabajo en el reporte de pago (al menos una) */
export function parsePaidLines(value: unknown): Result<PaidLine[]> {
  if (!Array.isArray(value) || value.length === 0) return { ok: false, error: 'Faltan las líneas del pago' }
  if (value.length > FARE_LIMITS.lines) return { ok: false, error: `Un pago puede tener hasta ${FARE_LIMITS.lines} líneas` }
  const lines: PaidLine[] = []
  for (const raw of value) {
    const item = raw as Record<string, unknown> | null
    const label = cleanLabel(item?.label)
    if (!label) return { ok: false, error: 'Escribe el nombre de cada línea del pago' }
    const amount = amountOf(item?.amount)
    if (amount === null) return { ok: false, error: `Revisa el monto de «${label}»` }
    const percent = item?.percent === null || item?.percent === undefined ? null : percentOf(item.percent)
    if (item?.percent !== null && item?.percent !== undefined && percent === null) {
      return { ok: false, error: `El porcentaje de «${label}» debe ser de 0 a 100` }
    }
    lines.push({ label, percent, amount })
  }
  return { ok: true, value: lines }
}

/**
 * Cómo paga la compañía (tipo fare_share). `current` son los datos guardados:
 * lo que no venga se conserva, y si no hay nada se usan los porcentajes comunes.
 */
export function parseFareSettings(value: unknown, current: FareSettings | null): Result<FareSettings> {
  const base = current ?? defaultFareSettings()
  if (value === undefined) return { ok: true, value: base }
  if (!value || typeof value !== 'object') return { ok: false, error: 'Datos inválidos' }
  const body = value as Record<string, unknown>

  const role = body.role === undefined ? base.role : body.role
  if (!isFareRole(role)) return { ok: false, error: 'Elige tu caso: chofer de la compañía, dueño del vehículo o chofer de un dueño' }
  if (body.hasDriver !== undefined && typeof body.hasDriver !== 'boolean') return { ok: false, error: 'Datos inválidos' }
  if (body.companyPaysExtras !== undefined && typeof body.companyPaysExtras !== 'boolean') return { ok: false, error: 'Datos inválidos' }
  const companyPaysExtras = body.companyPaysExtras === undefined ? base.companyPaysExtras : body.companyPaysExtras === true
  // Se guarda aunque no seas dueño, para tenerlo al volver a ese caso (solo cuenta siendo dueño)
  const hasDriver = body.hasDriver === undefined ? base.hasDriver : body.hasDriver === true

  // Los % de cada caso se guardan aparte: los que se mandan se suman a los guardados
  let rolePlans: RolePlans = { ...base.rolePlans, [base.role]: base.plan }
  if (body.rolePlans !== undefined) {
    const parsed = parseRolePlans(body.rolePlans)
    if (!parsed.ok) return parsed
    rolePlans = { ...rolePlans, ...parsed.value }
  }
  // Al cambiar de caso sin mandar porcentajes, se usan los que ya tenía ese caso (o los comunes)
  let plan = role === base.role ? base.plan : rolePlans[role] ?? defaultPlan(role)
  if (body.plan !== undefined) {
    const parsed = parsePlan(body.plan, 'Tus porcentajes')
    if (!parsed.ok) return parsed
    plan = parsed.value
  }
  let driverPlan = base.driverPlan
  if (body.driverPlan !== undefined) {
    const parsed = parsePlan(body.driverPlan, 'Los porcentajes del chofer')
    if (!parsed.ok) return parsed
    driverPlan = parsed.value
  }
  if (plan.length === 0) return { ok: false, error: 'Agrega al menos un porcentaje' }
  const settings: FareSettings = {
    role, hasDriver, plan, rolePlans: { ...rolePlans, [role]: plan }, driverPlan: driverPlan.length > 0 ? driverPlan : defaultPlan('driver'), companyPaysExtras,
  }
  // Tus porcentajes y los de tu chofer tienen que cuadrar o la app calcularía mal
  const problem = fareSettingsProblem(settings)
  if (problem) return { ok: false, error: problem }
  return { ok: true, value: settings }
}

// ── Leer lo guardado (sin confiar en el JSON) ─────────────────────────────────

function readPlan(json: Prisma.JsonValue | null | undefined): PlanLine[] | null {
  if (json === null || json === undefined) return null
  const parsed = parsePlan(json, 'plan')
  return parsed.ok ? parsed.value : null
}

/** Líneas de la tarifa guardadas ([] si no hay o no son válidas) */
export function readFareCharges(json: Prisma.JsonValue | null | undefined): FareCharge[] {
  if (!Array.isArray(json) || json.length === 0) return []
  const parsed = parseCharges(json)
  return parsed.ok ? parsed.value : []
}

function readPaidLines(json: Prisma.JsonValue | null | undefined): PaidLine[] | null {
  if (!Array.isArray(json)) return null
  const parsed = parsePaidLines(json)
  return parsed.ok ? parsed.value : null
}

type FareColumns = Pick<
  PayCompanyRow,
  'payType' | 'fareRole' | 'fareHasDriver' | 'farePlan' | 'fareRolePlans' | 'driverPlan' | 'fareCompanyPaysExtras' | 'parkingAllowance'
>

/** Lo de la compañía con que se lee lo que te toca de un trabajo: sus % y su parking fijo */
export type ShareColumns = Pick<PayCompanyRow, 'payType' | 'fareRole' | 'farePlan' | 'parkingAllowance'>

/** El parking fijo de la compañía como parking garantizado (null si no tiene) */
const floorOf = (allowance: number | null | undefined): number | null => (allowance && allowance > 0 ? allowance : null)

/** Tus % de ahora (los guardados o, si no hay, los comunes de tu caso) */
function planOf(company: Pick<PayCompanyRow, 'fareRole' | 'farePlan'>): PlanLine[] {
  return readPlan(company.farePlan) ?? defaultPlan(isFareRole(company.fareRole) ? company.fareRole : 'driver')
}

/** Los % guardados de cada caso (lo que no sea válido se descarta) */
function readRolePlans(json: Prisma.JsonValue | null | undefined): RolePlans {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return {}
  const plans: RolePlans = {}
  for (const role of FARE_ROLES) {
    const plan = readPlan(json[role.value])
    if (plan && plan.length > 0) plans[role.value] = plan
  }
  return plans
}

/** Configuración de porcentaje de la compañía, o null si no paga así */
export function fareSettingsOf(company: FareColumns): FareSettings | null {
  if (company.payType !== 'fare_share') return null
  const role = isFareRole(company.fareRole) ? company.fareRole : 'driver'
  // Los del caso actual siempre son farePlan (lo que usa toda la app)
  const plan = planOf(company)
  return {
    role,
    hasDriver: company.fareHasDriver,
    plan,
    rolePlans: { ...readRolePlans(company.fareRolePlans), [role]: plan },
    driverPlan: readPlan(company.driverPlan) ?? defaultPlan('driver'),
    companyPaysExtras: company.fareCompanyPaysExtras,
    parkingFloor: floorOf(company.parkingAllowance),
  }
}

/** Columnas de la compañía para guardar la configuración */
export function fareColumns(settings: FareSettings | null): Prisma.PayCompanyUncheckedUpdateInput {
  if (!settings) return { fareRole: null, fareHasDriver: false }
  return {
    fareRole: settings.role,
    fareHasDriver: settings.hasDriver,
    farePlan: settings.plan as unknown as Prisma.InputJsonValue,
    fareRolePlans: { ...settings.rolePlans, [settings.role]: settings.plan } as unknown as Prisma.InputJsonValue,
    driverPlan: settings.driverPlan as unknown as Prisma.InputJsonValue,
    fareCompanyPaysExtras: settings.companyPaysExtras,
  }
}

/**
 * Tolls, parking y misceláneos dentro del pago de un trabajo: con el reporte, lo
 * que pagaron en esas líneas; si no, tu % de ellas según los % de su compañía.
 * El parking va con el garantizado de la compañía solo si el pago guardado
 * (`amount`) ya lo trae: así el pago sin los gastos sale siempre bien.
 */
export function fareRefundsOf(row: Pick<JobFare, 'charges' | 'paidLines'>, company: ShareColumns | null | undefined, amount: number | null): Record<FareExtraKey, number> {
  const charges = readFareCharges(row.charges)
  const paidLines = readPaidLines(row.paidLines)
  if (!company) return fareRefunds(charges, paidLines, [])
  const plan = planOf(company)
  if (paidLines) return fareRefunds(charges, paidLines, plan)
  const floor = company.payType === 'fare_share' ? floorOf(company.parkingAllowance) : null
  return fareRefunds(charges, null, plan, storedParkingFloor(charges, plan, floor, amount))
}

/** Lo que la compañía paga para la gasolina dentro del pago de un trabajo (Fuel Surcharge, TMP Fuel) */
export function fareFuelBackOf(row: Pick<JobFare, 'charges' | 'paidLines'>, farePlan: Prisma.JsonValue | null | undefined): number {
  return fareFuelBack(readFareCharges(row.charges), readPaidLines(row.paidLines), readPlan(farePlan) ?? [])
}

export function serializeFare(row: JobFare, company: ShareColumns | null | undefined, amount: number | null): JobFareInfo {
  return {
    refunds: fareRefundsOf(row, company, amount),
    charges: readFareCharges(row.charges),
    chargesTotal: row.chargesTotal,
    expectedPay: row.expectedPay,
    expectedDriverPay: row.expectedDriverPay,
    byDriver: row.byDriver,
    passenger: row.passenger,
    requirements: row.requirements,
    serviceType: row.serviceType,
    account: row.account,
    billing: row.billing,
    collect: row.collect,
    paidLines: readPaidLines(row.paidLines),
    paidTotal: row.paidTotal,
    reconciledAt: row.reconciledAt?.toISOString() ?? null,
    driverPaidLines: readPaidLines(row.driverPaidLines),
    driverPaidTotal: row.driverPaidTotal,
    driverReconciledAt: row.driverReconciledAt?.toISOString() ?? null,
  }
}

/**
 * Los porcentajes cambiaron: se recalcula lo que toca en los trabajos de la
 * compañía que todavía no tienen su reporte de pago (lo ya pagado no cambia).
 * Tu parte y la de tu chofer se revisan cada una por su lado.
 */
export async function recomputeCompanyFares(tx: Prisma.TransactionClient, userId: string, companyId: string, settings: FareSettings): Promise<number> {
  const fares = await tx.jobFare.findMany({
    where: { userId, entry: { companyId, userId }, OR: [{ reconciledAt: null }, { driverReconciledAt: null }] },
    select: {
      id: true, charges: true, byDriver: true, entryId: true, reconciledAt: true, driverReconciledAt: true,
      expectedPay: true, expectedDriverPay: true, entry: { select: { duration: true, paymentStatus: true } },
    },
  })
  let changed = 0
  for (const fare of fares) {
    const charges = readFareCharges(fare.charges)
    if (charges.length === 0) continue
    const amounts = fareAmounts(charges, settings, fare.byDriver)
    const data: Prisma.JobFareUncheckedUpdateInput = {}
    if (!fare.reconciledAt && amounts.expectedPay !== fare.expectedPay) data.expectedPay = amounts.expectedPay
    if (!fare.driverReconciledAt && amounts.expectedDriverPay !== fare.expectedDriverPay) data.expectedDriverPay = amounts.expectedDriverPay
    if (Object.keys(data).length === 0) continue
    await tx.jobFare.update({ where: { id: fare.id }, data })
    if (data.expectedPay !== undefined && fare.entry.paymentStatus === 'pending') {
      await tx.paymentEntry.update({ where: { id: fare.entryId }, data: payColumns(amounts.expectedPay, fare.entry.duration) })
    }
    changed += 1
  }
  return changed
}

/** Pago del trabajo y su tarifa por hora */
export function payColumns(amount: number, seconds: number | null): { amount: number; hourlyRate: number } {
  const pay = Math.max(0, round2(amount))
  return { amount: pay, hourlyRate: seconds && seconds > 0 ? pay / (seconds / 3600) : 0 }
}

/** Datos de la tarifa del viaje que se guardan con el trabajo */
export interface FareJobDetails {
  charges: FareCharge[]
  byDriver: boolean
  passenger: string | null
  requirements: string | null
  serviceType: string | null
  account: string | null
  billing: string | null
  collect: boolean | null
}

/** Columnas de la tarifa con lo que toca según los porcentajes de la compañía */
export function fareRowData(details: FareJobDetails, settings: FareSettings) {
  const amounts = fareAmounts(details.charges, settings, details.byDriver)
  return {
    ...details,
    charges: details.charges as unknown as Prisma.InputJsonValue,
    chargesTotal: round2(details.charges.reduce((sum, c) => sum + c.amount, 0)),
    expectedPay: amounts.expectedPay,
    expectedDriverPay: amounts.expectedDriverPay,
  }
}

function optionalString(value: unknown, field: string, max: number): Result<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null }
  if (typeof value !== 'string') return { ok: false, error: `${field}: datos inválidos` }
  const text = value.replaceAll(/\s+/g, ' ').trim()
  if (text.length > max) return { ok: false, error: `${field}: máximo ${max} caracteres` }
  return { ok: true, value: text || null }
}

/** Valida la tarifa y los datos del viaje que llegan del cliente */
export function parseFareJobDetails(body: Record<string, unknown>, canHaveDriver: boolean): Result<FareJobDetails> {
  const charges = parseCharges(body.charges)
  if (!charges.ok) return charges
  if (body.byDriver !== undefined && typeof body.byDriver !== 'boolean') return { ok: false, error: 'Datos inválidos' }
  if (body.collect !== undefined && body.collect !== null && typeof body.collect !== 'boolean') return { ok: false, error: 'Datos inválidos' }
  const texts = {
    passenger: optionalString(body.passenger, 'El pasajero', 80),
    requirements: optionalString(body.requirements, 'Las indicaciones', FARE_LIMITS.text),
    serviceType: optionalString(body.serviceType, 'El servicio', 80),
    account: optionalString(body.account, 'La cuenta', 80),
    billing: optionalString(body.billing, 'El método', 60),
  }
  for (const value of Object.values(texts)) if (!value.ok) return value
  const text = (key: keyof typeof texts) => (texts[key] as { ok: true; value: string | null }).value
  return {
    ok: true,
    value: {
      charges: charges.value,
      byDriver: canHaveDriver && body.byDriver === true,
      passenger: text('passenger'),
      requirements: text('requirements'),
      serviceType: text('serviceType'),
      account: text('account'),
      billing: text('billing'),
      collect: typeof body.collect === 'boolean' ? body.collect : null,
    },
  }
}
