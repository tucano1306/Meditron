import { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { recalculateAfterCompanyChange, recalculateCompanyAmounts } from './pay-periods'
import { followNewGuide } from './pay-guide-store'
import { presetRulesOf } from './vehicle-presets'
import { returnMisplacedJobs } from './misplaced-jobs'
import { splitEmails } from './company-input'
import { readGratuities, readVehicleRates, vehicleTerms, type VehicleGratuity, type VehicleRate } from './pay-guide'
import { readSchedules } from './pay-schedule'
import { STARTER_COMPANY_NAME, STARTER_OVERTIME_MULTIPLIER, starterCompanyOf } from './work-profiles'
import {
  dateKeyToUTC,
  defaultCompany,
  FIRST_RULE_DATE,
  isPayType,
  toDateKey,
  type Company,
} from './companies'

const companyInclude = {
  payRules: { orderBy: { effectiveFrom: 'asc' } },
} satisfies Prisma.CompanyInclude

type DbCompany = Prisma.CompanyGetPayload<{ include: typeof companyInclude }>

export function serializeCompany(c: DbCompany): Company {
  return {
    id: c.id,
    name: c.name,
    color: c.color,
    weekStartsOn: c.weekStartsOn,
    paySchedules: readSchedules(c.paySchedules),
    trackJobNumber: c.trackJobNumber,
    trackVehicle: c.trackVehicle,
    trackServiceType: c.trackServiceType,
    trackCompanyPaid: c.trackCompanyPaid,
    trackTrip: c.trackTrip,
    trackPayDetail: c.trackPayDetail,
    timerEnabled: c.timerEnabled,
    archived: c.archived,
    sortOrder: c.sortOrder,
    reportEmails: splitEmails(c.reportEmails),
    autoSendReport: c.autoSendReport,
    breakMinutes: c.breakMinutes,
    breakAfterHours: c.breakAfterHours,
    payRules: c.payRules.map(r => ({
      id: r.id,
      effectiveFrom: toDateKey(r.effectiveFrom),
      payType: isPayType(r.payType) ? r.payType : 'hourly',
      hourlyRate: r.hourlyRate,
      overtimeAfterHours: r.overtimeAfterHours,
      overtimeMultiplier: r.overtimeMultiplier,
      vehicleRates: readVehicleRates(r.gratuities),
      gratuities: readGratuities(r.gratuities),
      minHours: r.minHours,
    })),
  }
}

/**
 * Lo que paga según el vehículo (la propina fija y la hora) para guardarlo en la
 * base, en la columna de las propinas: [{ vehicle, amount, rate }]. null: nada
 */
export function vehicleTermsJson(gratuities: readonly VehicleGratuity[] | undefined, rates: readonly VehicleRate[] | undefined): Prisma.InputJsonValue | typeof Prisma.DbNull {
  const terms = vehicleTerms(gratuities ?? [], rates ?? [])
  return terms.length > 0 ? (terms as unknown as Prisma.InputJsonValue) : Prisma.DbNull
}

/** Compañías por hora del usuario, solo para leer (no crea ni adopta nada) */
export async function loadCompanies(userId: string): Promise<Company[]> {
  const rows = await prisma.company.findMany({
    where: { userId },
    include: companyInclude,
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  })
  return rows.map(serializeCompany)
}

// Compara el nombre de una compañía con el texto de una nota sin importar
// mayúsculas, acentos, espacios ni apóstrofos ("Larry's" ≈ "larrys").
function normalize(text: string): string {
  return text.normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll(/[^a-z0-9]/g, '')
}

export function noteMentionsCompany(note: string | null, company: Company): boolean {
  if (!note) return false
  const firstWord = normalize(company.name.split(/\s+/)[0] ?? '')
  return firstWord.length >= 3 && normalize(note).includes(firstWord)
}

/**
 * Trabajos sin compañía (creados antes de existir las compañías): van a la
 * compañía que mencione su nota o, si ninguna, a la compañía por defecto.
 */
async function adoptOrphanEntries(userId: string, companies: Company[]) {
  const orphans = await prisma.timeEntry.findMany({
    where: { userId, companyId: null },
    select: { id: true, observation: true, date: true },
  })
  const fallback = defaultCompany(companies)
  if (orphans.length === 0 || !fallback) return

  const byCompany = new Map<Company, typeof orphans>()
  for (const entry of orphans) {
    const company = companies.find(c => !c.archived && noteMentionsCompany(entry.observation, c)) ?? fallback
    byCompany.set(company, [...(byCompany.get(company) ?? []), entry])
  }
  for (const [company, entries] of byCompany) {
    await prisma.timeEntry.updateMany({
      where: { id: { in: entries.map(e => e.id) }, companyId: null },
      data: { companyId: company.id },
    })
    await recalculateCompanyAmounts(userId, company, entries.map(e => toDateKey(e.date)))
  }
}

/**
 * "Mi trabajo" de una cuenta sin compañías, con su tarifa y preparada para su
 * tipo de trabajo (overtime y qué se registra). Al entrar, varias pantallas
 * piden las compañías a la vez: con el candado de la cuenta solo una la crea.
 */
async function createStarterCompany(userId: string): Promise<void> {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`starter-company:${userId}`}))`
    if (await tx.company.count({ where: { userId } }) > 0) return
    const user = await tx.user.findUnique({ where: { id: userId }, select: { hourlyRate: true, workType: true } })
    const starter = starterCompanyOf(user?.workType)
    const overtime = starter.overtimeAfterHours !== null
    await tx.company.create({
      data: {
        userId,
        name: STARTER_COMPANY_NAME,
        trackJobNumber: starter.trackJobNumber,
        trackVehicle: starter.trackVehicle,
        trackTrip: starter.trackTrip,
        payRules: {
          create: {
            effectiveFrom: dateKeyToUTC(FIRST_RULE_DATE),
            payType: starter.payType,
            hourlyRate: user?.hourlyRate ?? 25,
            overtimeAfterHours: overtime ? starter.overtimeAfterHours : null,
            overtimeMultiplier: overtime ? STARTER_OVERTIME_MULTIPLIER : null,
          },
        },
      },
    })
  })
}

/**
 * Compañías del usuario. Un usuario nuevo empieza con "Mi trabajo" y puede
 * crear o editar las suyas desde la app.
 */
export async function getUserCompanies(userId: string): Promise<Company[]> {
  let companies = await loadCompanies(userId)
  if (companies.length === 0) {
    await createStarterCompany(userId)
    companies = await loadCompanies(userId)
  }
  await adoptOrphanEntries(userId, companies)
  const ready = await applyVehiclePresets(userId, companies)
  // Lo que un error pasó a otra compañía vuelve a la suya (con su tarifa ya puesta)
  await returnMisplacedJobs(userId, ready)
  return ready
}

/**
 * Lo que ya se sabe que paga la compañía según el vehículo (Larry's Private:
 * Sprinter $25 la hora y $25 de propina en cada trabajo; Mini Bus y Motorcoach
 * $30 la hora) se escribe una vez en su tarifa y sus trabajos se ponen al día
 * como al cambiar la tarifa: lo escrito a mano y lo ya cobrado o cotejado se
 * queda. Varias pantallas piden las compañías a la vez: con el candado solo
 * una la escribe.
 */
async function applyVehiclePresets(userId: string, companies: Company[]): Promise<Company[]> {
  const pending = companies.filter(company => presetRulesOf(company).length > 0)
  if (pending.length === 0) return companies
  for (const before of pending) {
    const from = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`vehicle-rates:${before.id}`}))`
      const fresh = await tx.company.findFirst({ where: { id: before.id, userId }, include: companyInclude })
      // Otra petición ya la escribió (o la compañía ya no está)
      const rules = fresh ? presetRulesOf(serializeCompany(fresh)) : []
      for (const { rule, rates, gratuities } of rules) {
        await tx.companyPayRule.update({ where: { id: rule.id }, data: { gratuities: vehicleTermsJson(gratuities, rates) } })
      }
      return rules.length > 0 ? rules[0].rule.effectiveFrom : null
    })
    if (!from) continue
    const after = (await loadCompanies(userId)).find(company => company.id === before.id)
    if (!after) continue
    await recalculateAfterCompanyChange(userId, before, after, from)
    await followNewGuide(userId, before, after, from)
  }
  return loadCompanies(userId)
}

/** Compañía del usuario por id, o null si no existe o es de otra persona. */
export async function getUserCompany(userId: string, companyId: unknown): Promise<Company | null> {
  if (typeof companyId !== 'string' || !companyId) return null
  const companies = await getUserCompanies(userId)
  return companies.find(c => c.id === companyId) ?? null
}

/**
 * Compañía para guardar un trabajo: la indicada (si es del usuario) o la
 * compañía por defecto si no se indicó ninguna. null = id inválido.
 */
export async function resolveWriteCompany(userId: string, companyId: unknown): Promise<Company | null> {
  const companies = await getUserCompanies(userId)
  if (companyId === undefined || companyId === null || companyId === '') return defaultCompany(companies)
  return companies.find(c => c.id === companyId) ?? null
}

/**
 * Compañía de un trabajo nuevo: la indicada (si es del usuario). Sin indicarla,
 * solo si tiene una sola compañía activa: con varias no se adivina, porque
 * quedaría en otra compañía. null = id inválido o no se sabe cuál.
 */
export async function resolveNewJobCompany(userId: string, companyId: unknown): Promise<Company | null> {
  const companies = await getUserCompanies(userId)
  if (companyId === undefined || companyId === null || companyId === '') {
    const active = companies.filter(c => !c.archived)
    return active.length === 1 ? active[0] : null
  }
  return companies.find(c => c.id === companyId) ?? null
}

/** Por qué no se puede crear el trabajo en la compañía pedida */
export const newJobCompanyError = (companyId: unknown): string =>
  companyId === undefined || companyId === null || companyId === '' ? 'Elige la compañía del trabajo' : 'Compañía no encontrada'
