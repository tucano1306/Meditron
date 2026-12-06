// Servidor del vehículo del usuario (uno por cuenta). Solo servidor.

import { prisma } from './prisma'
import type { Vehicle } from './vehicle'

const vehicleSelect = { make: true, model: true, year: true, plate: true, tankGallons: true } as const

/** El vehículo del usuario (null si no lo ha registrado) */
export async function getVehicle(userId: string): Promise<Vehicle | null> {
  return prisma.vehicle.findUnique({ where: { userId }, select: vehicleSelect })
}

export async function saveVehicle(userId: string, vehicle: Vehicle): Promise<Vehicle> {
  return prisma.vehicle.upsert({
    where: { userId },
    create: { ...vehicle, userId },
    update: vehicle,
    select: vehicleSelect,
  })
}

/** Solo los galones del tanque (se puede anotar al echar gasolina, sin lo demás) */
export async function saveTankGallons(userId: string, tankGallons: number | null): Promise<void> {
  await prisma.vehicle.upsert({ where: { userId }, create: { tankGallons, userId }, update: { tankGallons } })
}
