// Parking garantizado de las compañías que pagan un % de cada viaje. Larrys
// private paga mínimo $10 de parking en cada viaje con parking (si pagas más,
// te paga todo): la app se lo pone sola como «Parking fijo por trabajo», si la
// compañía no tiene uno escrito (lo escrito manda). Y los trabajos que ya
// estaban por cobrar con el parking que pagaste, y no con el garantizado, se
// ponen al día: solo los que siguen sin reporte de pago y con lo que tocaba
// sin el garantizado. Lo ya pagado no cambia, como al cambiar los % de la
// compañía. No hay acceso a la base de datos de producción para hacerlo a mano.

import type { PayCompany as PayCompanyRow } from '@prisma/client'
import { prisma } from './prisma'
import { applyPlan, parkingTopUp, round2 } from './fare-share'
import { fareSettingsOf, payColumns, readFareCharges } from './fare-store'
import { plainName } from './vehicle-presets'

interface ParkingPreset {
  /** Cómo empieza el nombre de la compañía, sin mayúsculas, acentos, espacios ni signos */
  readonly name: string
  /** Lo mínimo que paga de parking en cada viaje con parking */
  readonly floor: number
}

const PRESETS: readonly ParkingPreset[] = [{ name: 'larrys', floor: 10 }]

/** Hasta cuándo se pone solo: después, lo que tenga la compañía se queda como esté (también vacío) */
const PRESET_UNTIL = Date.parse('2027-01-31T23:59:59Z')

/** Usuarios ya revisados en este servidor: no se busca otra vez en cada petición */
const checked = new Set<string>()

const same = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 0.005

/** El parking fijo que le toca poner a la compañía (null si ya lo tiene o no es de las que se conocen) */
export function parkingPresetOf(company: Pick<PayCompanyRow, 'name' | 'payType' | 'archived' | 'parkingAllowance'>, now = Date.now()): number | null {
  if (company.archived || company.payType !== 'fare_share' || company.parkingAllowance !== null || now > PRESET_UNTIL) return null
  const name = plainName(company.name)
  return PRESETS.find(preset => name.startsWith(preset.name))?.floor ?? null
}

/**
 * Pone el parking garantizado que falta en las compañías que se conocen y al
 * día los trabajos sin reporte que se guardaron sin él. Un fallo no corta la
 * carga de las compañías: se intenta en la siguiente.
 */
export async function syncParkingFloors(userId: string): Promise<void> {
  if (checked.has(userId)) return
  try {
    const companies = await prisma.payCompany.findMany({ where: { userId, payType: 'fare_share' } })
    for (const company of companies) {
      const preset = parkingPresetOf(company)
      if (preset === null) {
        await repairCompanyJobs(userId, company)
        continue
      }
      // Solo si sigue sin parking fijo: otra petición o el usuario pudo ponerlo ya
      const { count } = await prisma.payCompany.updateMany({ where: { id: company.id, userId, parkingAllowance: null }, data: { parkingAllowance: preset } })
      if (count > 0) console.log(`Parking garantizado de ${preset} puesto en ${company.name}`)
      const fresh = await prisma.payCompany.findFirst({ where: { id: company.id, userId } })
      if (fresh) await repairCompanyJobs(userId, fresh)
    }
    checked.add(userId)
  } catch (error) {
    console.error('No se pudo poner al día el parking garantizado:', error)
  }
}

/**
 * Los trabajos de la compañía sin reporte de pago cuyo «lo que te toca» se
 * guardó sin el parking garantizado: se pone con él, y también lo que te deben
 * si sigue por cobrar. Los que no cuadran con la cuenta sin el garantizado (a
 * mano, de otra versión de los %) no se tocan.
 */
async function repairCompanyJobs(userId: string, company: PayCompanyRow): Promise<number> {
  const settings = fareSettingsOf(company)
  const floor = settings?.parkingFloor
  if (!settings || !floor) return 0
  const fares = await prisma.jobFare.findMany({
    where: { userId, reconciledAt: null, paidTotal: null, entry: { companyId: company.id, userId } },
    select: { id: true, charges: true, expectedPay: true, entryId: true, entry: { select: { amount: true, duration: true, paymentStatus: true } } },
  })
  let changed = 0
  for (const fare of fares) {
    const charges = readFareCharges(fare.charges)
    if (charges.length === 0 || parkingTopUp(charges, settings.plan, floor) < 0.005) continue
    const without = applyPlan(charges, settings.plan).total
    const withFloor = round2(applyPlan(charges, settings.plan, floor).total)
    if (!same(fare.expectedPay, without)) continue
    const pending = fare.entry.paymentStatus === 'pending' && same(fare.entry.amount, without)
    await prisma.$transaction(async tx => {
      // Solo si siguen como se leyeron: otra petición pudo cambiarlos ya
      const { count } = await tx.jobFare.updateMany({
        where: { id: fare.id, userId, reconciledAt: null, paidTotal: null, expectedPay: fare.expectedPay },
        data: { expectedPay: withFloor },
      })
      if (count === 0 || !pending) return
      await tx.paymentEntry.updateMany({
        where: { id: fare.entryId, userId, paymentStatus: 'pending', amount: fare.entry.amount },
        data: payColumns(withFloor, fare.entry.duration),
      })
    })
    changed += 1
  }
  if (changed > 0) console.log(`${company.name}: ${changed} trabajos puestos al día con el parking garantizado`)
  return changed
}
