// Lo que ya se sabe que paga una compañía según el vehículo, por su nombre.
// Larry's Private paga Sprinter a $25 la hora y Mini Bus y Motorcoach a $30, y
// en cada trabajo con Sprinter una propina (gratuity) de $25: la app lo pone
// sola en su tarifa, sin tener que escribirlo. Lo escrito manda: si ya hay una
// hora por vehículo escrita en alguna versión de la tarifa, las horas no se
// tocan; si ya hay una propina escrita para un vehículo, la suya tampoco. Sin
// dependencias de servidor: se puede probar suelto.

import type { Company, PayRule } from './companies'
import type { VehicleGratuity, VehicleRate } from './pay-guide'
import { vehicleKind } from './vehicle-kind'

interface VehiclePreset {
  /** Cómo empieza el nombre de la compañía, sin mayúsculas, acentos, espacios ni signos */
  readonly name: string
  /** La tarifa general con la que vale: una versión con otra tarifa es otro acuerdo y no se toca */
  readonly general: number
  /** La hora de cada vehículo */
  readonly rates: readonly VehicleRate[]
  /** La propina fija de cada trabajo hecho con ese vehículo */
  readonly gratuities: readonly VehicleGratuity[]
}

const PRESETS: readonly VehiclePreset[] = [
  {
    name: 'larrys',
    general: 30,
    rates: [
      { vehicle: 'sprinter', rate: 25 },
      { vehicle: 'mini-bus', rate: 30 },
      { vehicle: 'motorcoach', rate: 30 },
    ],
    gratuities: [{ vehicle: 'sprinter', amount: 25 }],
  },
]

/** "Larry's Private" → "larrysprivate" */
export const plainName = (text: string) => text.normalize('NFD').replaceAll(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll(/[^a-z0-9]/g, '')

export interface PresetRule {
  readonly rule: PayRule & { readonly id: string }
  /** Cómo quedan, con lo que ya tenía y lo que le faltaba */
  readonly rates: readonly VehicleRate[]
  readonly gratuities: readonly VehicleGratuity[]
}

/**
 * Las versiones de la tarifa a las que les falta algo de lo que paga la
 * compañía según el vehículo, con cómo quedan. Vacío si la compañía no es una
 * de las que se conocen, si está archivada o si ya tiene escrito todo eso.
 */
export function presetRulesOf(company: Company): PresetRule[] {
  if (company.archived) return []
  const name = plainName(company.name)
  const preset = PRESETS.find(candidate => name.startsWith(candidate.name))
  if (!preset) return []
  const rules = company.payRules
  const addRates = !rules.some(rule => (rule.vehicleRates ?? []).length > 0)
  const written = new Set(rules.flatMap(rule => rule.gratuities.map(item => vehicleKind(item.vehicle))))
  const addGratuities = preset.gratuities.filter(item => !written.has(vehicleKind(item.vehicle)))
  if (!addRates && addGratuities.length === 0) return []
  return rules.flatMap(rule => (rule.id && rule.hourlyRate === preset.general
    ? [{
        rule: { ...rule, id: rule.id },
        rates: addRates ? preset.rates : rule.vehicleRates ?? [],
        gratuities: [...rule.gratuities, ...addGratuities],
      }]
    : []))
}
