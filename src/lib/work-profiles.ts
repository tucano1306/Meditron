// Tipos de trabajo. Al registrarse cada persona dice a qué se dedica y la app
// se adapta: con qué compañía empieza (cómo le suelen pagar en ese oficio),
// qué opciones de choferes le ofrece y los consejos de la pantalla de inicio.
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
  /** Consejos de la pantalla de inicio (pocos y cortos) */
  tips: readonly string[]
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
    tips: [
      'Cada trabajo guarda su número, el vehículo y la ruta del viaje con la captura del GPS.',
      'Si te pagan un % de cada viaje, crea la compañía en Por Pago con «% del viaje»: subes la captura y la app calcula lo que te toca.',
      'En Por Pago → Gasolina anotas lo que echas y ves tu gasto de la semana y del mes.',
    ],
  },
  {
    value: 'delivery',
    label: 'Delivery y apps',
    examples: 'Uber, Lyft, DoorDash, Instacart, paquetería',
    driving: true,
    mainMode: 'payment',
    companyExample: 'Ej: Uber',
    starter: HOURLY,
    tips: [
      'En Por Pago crea una compañía por cada app con pago «Variable»: al terminar cada viaje anotas lo que te pagó.',
      'Activa «Ruta del viaje» en la compañía y la app saca solas las millas y el tiempo.',
      'En Gasolina anotas lo que echas y ves cuánto te queda de verdad.',
    ],
  },
  {
    value: 'healthcare',
    label: 'Salud',
    examples: 'Médico, enfermería, terapia, cuidado de personas',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Hospital General',
    starter: WEEKLY_OVERTIME,
    tips: [
      'Si trabajas en varios hospitales o clínicas, crea una compañía por cada uno con su tarifa.',
      'Empiezas con overtime después de 40 h por semana. Si te lo pagan por día (después de 8 o 12 h), cámbialo en Configurar.',
      'No anotes nombres ni datos de pacientes en las notas.',
    ],
  },
  {
    value: 'food_retail',
    label: 'Restaurante o tienda',
    examples: 'Comida rápida, cocina, mesero, cajero, almacén',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Restaurante El Sol',
    starter: WEEKLY_OVERTIME,
    tips: [
      'Marca entrada y salida con el cronómetro: pasadas las 40 h de la semana la app te calcula el overtime.',
      'Si te descuentan el break de comida, actívalo en Configurar y se resta solo de cada turno.',
      'Si tienes dos trabajos, crea una compañía para cada uno: cada una lleva su semana de pago.',
    ],
  },
  {
    value: 'trades',
    label: 'Construcción y oficios',
    examples: 'Construcción, electricista, plomería, pintura, mecánica',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Constructora Pérez',
    starter: WEEKLY_OVERTIME,
    tips: [
      'Crea una compañía por cada contratista o empresa que te paga por hora.',
      'Si cobras por trabajo terminado, usa Por Pago con pago «Por trabajo» o «Variable».',
      'El día en que empieza tu semana de pago y el overtime se ajustan en Configurar.',
    ],
  },
  {
    value: 'cleaning',
    label: 'Limpieza y hogar',
    examples: 'Limpieza, jardinería, niñera, mudanzas',
    driving: false,
    mainMode: 'payment',
    companyExample: 'Ej: Familia Gómez',
    starter: HOURLY,
    tips: [
      'Si te pagan por casa o por servicio, usa Por Pago: crea cada cliente con pago «Por trabajo».',
      'Si te pagan por día, elige «Por día»: se cuenta una vez aunque hagas varios registros ese día.',
      'En Cobros ves quién te debe y desde cuándo.',
    ],
  },
  {
    value: 'office',
    label: 'Oficina o remoto',
    examples: 'Administración, atención al cliente, ventas',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Oficina Central',
    starter: WEEKLY_OVERTIME,
    tips: [
      'Marca tu entrada y salida: si pasas de 40 h a la semana, la app calcula el overtime.',
      'El PDF de la semana sale con un toque, y puede llegarle solo a tu jefe cada semana.',
      'Si te descuentan el almuerzo, actívalo como break en Configurar.',
    ],
  },
  {
    value: 'other',
    label: 'Otro',
    examples: 'Cualquier otro trabajo',
    driving: false,
    mainMode: 'hourly',
    companyExample: 'Ej: Mi trabajo',
    starter: HOURLY,
    tips: [
      'Por Hora es para trabajos que pagan por hora, con overtime si aplica.',
      'Por Pago es para los que pagan por día, por trabajo o un monto distinto cada vez.',
      'Puedes tener varias compañías y cambiar entre ellas cuando quieras.',
    ],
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
