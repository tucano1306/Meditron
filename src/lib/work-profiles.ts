// Tipos de trabajo. Al registrarse cada persona dice a qué se dedica y la app
// se adapta: con qué compañía empieza (cómo le suelen pagar en ese oficio),
// qué opciones de choferes le ofrece y los niveles de su guía para empezar.
// Las cuentas de antes no tienen tipo: para ellas todo sigue como estaba.
// Lo comparten el servidor y la app.

import type { PayType } from './companies'

export type WorkType = 'driver' | 'delivery' | 'healthcare' | 'food_retail' | 'trades' | 'cleaning' | 'office' | 'other'

/** Primera compañía por hora que se crea para la persona */
export interface StarterCompany {
  payType: PayType
  /** Horas antes del overtime (null si paga solo por hora) */
  overtimeAfterHours: number | null
  trackJobNumber: boolean
  trackVehicle: boolean
  trackTrip: boolean
}

export interface WorkProfile {
  value: WorkType
  label: string
  /** Oficios de ejemplo, para reconocerse en la lista */
  examples: string
  /** Choferes y repartidores: ruta del viaje, vehículo, gasolina y % del viaje */
  driving: boolean
  /** Dónde lleva la mayor parte de su trabajo */
  mainMode: 'hourly' | 'payment'
  /** Nombre de ejemplo al crear una compañía */
  companyExample: string
  starter: StarterCompany
}

/** Overtime habitual en EE. UU.: después de 40 h por semana, a tiempo y medio */
const WEEKLY_OVERTIME: StarterCompany = { payType: 'weekly_overtime', overtimeAfterHours: 40, trackJobNumber: false, trackVehicle: false, trackTrip: false }
const HOURLY: StarterCompany = { payType: 'hourly', overtimeAfterHours: null, trackJobNumber: false, trackVehicle: false, trackTrip: false }
export const STARTER_OVERTIME_MULTIPLIER = 1.5
export const STARTER_COMPANY_NAME = 'Mi trabajo'

export const WORK_PROFILES: readonly WorkProfile[] = [
  {
    value: 'driver',
    label: 'Chofer',
    examples: 'Limusina, taxi, camión, chofer de compañía',
    driving: true,
    mainMode: 'hourly',
    companyExample: 'Ej: Transportes ABC',
    starter: { ...HOURLY, trackJobNumber: true, trackVehicle: true, trackTrip: true },
  },
  {
    value: 'delivery',
    label: 'Delivery y apps',
    examples: 'Uber, Lyft, DoorDash, Instacart, paquetería',
    driving: true,
    mainMode: 'payment',
    companyExample: 'Ej: Uber',
    starter: HOURLY,
  },
  {
    value: 'healthcare',
    label: 'Salud',
    examples: 'Médico, enfermería, terapia, cuidado de personas',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Hospital General',
    starter: WEEKLY_OVERTIME,
  },
  {
    value: 'food_retail',
    label: 'Restaurante o tienda',
    examples: 'Comida rápida, cocina, mesero, cajero, almacén',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Restaurante El Sol',
    starter: WEEKLY_OVERTIME,
  },
  {
    value: 'trades',
    label: 'Construcción y oficios',
    examples: 'Construcción, electricista, plomería, pintura, mecánica',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Constructora Pérez',
    starter: WEEKLY_OVERTIME,
  },
  {
    value: 'cleaning',
    label: 'Limpieza y hogar',
    examples: 'Limpieza, jardinería, niñera, mudanzas',
    driving: false,
    mainMode: 'payment',
    companyExample: 'Ej: Familia Gómez',
    starter: HOURLY,
  },
  {
    value: 'office',
    label: 'Oficina o remoto',
    examples: 'Administración, atención al cliente, ventas',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Oficina Central',
    starter: WEEKLY_OVERTIME,
  },
  {
    value: 'other',
    label: 'Otro',
    examples: 'Cualquier otro trabajo',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Mi trabajo',
    starter: HOURLY,
  },
]

export function isWorkType(value: unknown): value is WorkType {
  return WORK_PROFILES.some(p => p.value === value)
}

/** Perfil del tipo de trabajo, o null si la cuenta no tiene (cuentas de antes) */
export function workProfileOf(type: string | null | undefined): WorkProfile | null {
  return WORK_PROFILES.find(p => p.value === type) ?? null
}

/**
 * Si se le ofrecen las opciones de choferes (ruta del viaje, vehículo,
 * gasolina, % del viaje). Sin tipo de trabajo se ofrece todo, como antes.
 */
export function offersDrivingTools(type: string | null | undefined): boolean {
  return workProfileOf(type)?.driving ?? true
}

/** Primera compañía por hora; sin tipo de trabajo, la de siempre (solo por hora) */
export function starterCompanyOf(type: string | null | undefined): StarterCompany {
  return workProfileOf(type)?.starter ?? HOURLY
}
