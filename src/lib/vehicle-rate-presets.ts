// La hora según el vehículo que ya se sabe de una compañía por su nombre.
// Larry's Private paga Sprinter a $25 la hora y Mini Bus y Motorcoach a $30:
// la app lo pone sola en su tarifa, sin tener que escribirlo. Si ya hay una
// hora por vehículo escrita en alguna versión de la tarifa, no se toca nada
// (lo escrito manda). Sin dependencias de servidor: se puede probar suelto.

import type { Company, PayRule } from './companies'
import type { VehicleRate } from './pay-guide'

interface VehicleRatePreset {
  /** Cómo empieza el nombre de la compañía, sin mayúsculas, acentos, espacios ni signos */
  readonly name: string
  /** La tarifa general con la que vale: una versión con otra tarifa es otro acuerdo y no se toca */
  readonly general: number
  readonly rates: readonly VehicleRate[]
}

const PRESETS: readonly VehicleRatePreset[] = [
  {
    name: 'larrys',
    general: 30,
    rates: [
      { vehicle: 'sprinter', rate: 25 },
      { vehicle: 'mini-bus', rate: 30 },
      { vehicle: 'motorcoach', rate: 30 },
    ],
  },
]

/** "Larry's Private" → "larrysprivate" */
const plainName = (text: string) => text.normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll(/[^a-z0-9]/g, '')

export interface PresetRule {
  readonly rule: PayRule & { readonly id: string }
  readonly rates: readonly VehicleRate[]
}

/**
 * Las versiones de la tarifa a las que les falta la hora por vehículo que paga
 * la compañía, con la que les toca. Vacío si la compañía no es una de las que
 * se conocen, si está archivada o si ya tiene alguna hora por vehículo escrita.
 */
export function presetRulesOf(company: Company): PresetRule[] {
  if (company.archived) return []
  const name = plainName(company.name)
  const preset = PRESETS.find(candidate => name.startsWith(candidate.name))
  if (!preset) return []
  if (company.payRules.some(rule => (rule.vehicleRates ?? []).length > 0)) return []
  return company.payRules.flatMap(rule => (rule.id && rule.hourlyRate === preset.general ? [{ rule: { ...rule, id: rule.id }, rates: preset.rates }] : []))
}
