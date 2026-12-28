// Extra Stops: antes la app no los contaba (salían como «ya va en el Flat Rate»).
// Los trabajos por cobrar que tienen Extra Stops en su tarifa y se guardaron
// sin ellos se ponen al día una vez: lo que te toca y lo que te deben. Solo los
// que siguen sin reporte de pago y con la cuenta de antes; lo ya pagado, lo
// escrito a mano y lo de otra versión de los % no se tocan (como al cambiar los
// % de la compañía). Cada compañía con sus propios % y sus trabajos: nada se
// mezcla entre compañías. No hay acceso a la base de datos de producción para
// hacerlo a mano.

import { prisma } from './prisma'
import { applyPlan, isStopCharge, round2, type FareCharge, type PlanLine } from './fare-share'
import { fareSettingsOf, payColumns, readFareCharges } from './fare-store'

/** Usuarios ya revisados en este servidor: no se busca otra vez en cada petición */
const checked = new Set<string>()

const same = (a: number | null, b: number) => a !== null && Math.abs(a - b) < 0.005

/**
 * Lo que se guardó antes (sin los stops: con o sin el parking garantizado) y
 * lo que toca ahora con la misma cuenta; null si no cambia o no es la de antes
 */
function updated(charges: readonly FareCharge[], plan: readonly PlanLine[], floor: number | null | undefined, stored: number | null): number | null {
  const without = charges.filter(charge => !isStopCharge(charge.label))
  for (const parking of floor ? [null, floor] : [null]) {
    const before = round2(applyPlan(without, plan, parking).total)
    if (!same(stored, before)) continue
    const after = round2(applyPlan(charges, plan, parking).total)
    return same(before, after) ? null : after
  }
  return null
}

/** Pone al día los trabajos por cobrar con Extra Stops. Un fallo no corta la carga: se intenta en la siguiente */
export async function syncStopFares(userId: string): Promise<void> {
  if (checked.has(userId)) return
  try {
    const companies = await prisma.payCompany.findMany({ where: { userId, payType: 'fare_share' } })
    for (const company of companies) {
      const settings = fareSettingsOf(company)
      if (!settings) continue
      const fares = await prisma.jobFare.findMany({
        where: { userId, entry: { companyId: company.id, userId }, OR: [{ reconciledAt: null }, { driverReconciledAt: null }] },
        select: {
          id: true, charges: true, byDriver: true, entryId: true, reconciledAt: true, driverReconciledAt: true, paidTotal: true,
          expectedPay: true, expectedDriverPay: true, entry: { select: { amount: true, duration: true, paymentStatus: true } },
        },
      })
      let changed = 0
      for (const fare of fares) {
        const charges = readFareCharges(fare.charges)
        if (!charges.some(charge => isStopCharge(charge.label))) continue
        const mine = !fare.reconciledAt && fare.paidTotal === null ? updated(charges, settings.plan, settings.parkingFloor, fare.expectedPay) : null
        const driver = fare.byDriver && !fare.driverReconciledAt && settings.role === 'owner' && settings.hasDriver
          ? updated(charges, settings.driverPlan, null, fare.expectedDriverPay)
          : null
        if (mine === null && driver === null) continue
        const pending = mine !== null && fare.entry.paymentStatus === 'pending' && same(fare.entry.amount, fare.expectedPay ?? -1)
        await prisma.$transaction(async tx => {
          // Solo si siguen como se leyeron: otra petición pudo cambiarlos ya
          const { count } = await tx.jobFare.updateMany({
            where: { id: fare.id, userId, expectedPay: fare.expectedPay, expectedDriverPay: fare.expectedDriverPay, ...(mine === null ? {} : { reconciledAt: null, paidTotal: null }) },
            data: { ...(mine === null ? {} : { expectedPay: mine }), ...(driver === null ? {} : { expectedDriverPay: driver }) },
          })
          if (count === 0 || !pending || mine === null) return
          await tx.paymentEntry.updateMany({
            where: { id: fare.entryId, userId, paymentStatus: 'pending', amount: fare.entry.amount },
            data: payColumns(mine, fare.entry.duration),
          })
        })
        changed += 1
      }
      if (changed > 0) console.log(`${company.name}: ${changed} trabajos con Extra Stops puestos al día`)
    }
    checked.add(userId)
  } catch (error) {
    console.error('No se pudieron poner al día los trabajos con Extra Stops:', error)
  }
}
