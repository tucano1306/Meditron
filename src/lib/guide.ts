// Guía para empezar: niveles cortos que llevan a la persona nueva, paso a paso,
// a usar la app. Cada nivel se completa solo cuando lo hace de verdad (lo dicen
// sus datos) y la app le señala dónde tocar. Sin Prisma: lo comparten el
// servidor y la app.

import { workProfileOf, type WorkType } from './work-profiles'

export type GuideStepId = 'company' | 'vehicle' | 'fuel' | 'job' | 'fuelCycle' | 'paid'

/**
 * Un trabajo que todavía no cuenta: el cronómetro sigue corriendo ('running')
 * o ya lo anotó pero falta cerrarlo ('open'); null si no tiene ninguno
 */
export type GuideOpenJob = 'running' | 'open' | null

/** Lo que dice el servidor: qué niveles ya hizo */
export interface GuideProgress {
  done: Record<GuideStepId, boolean>
  /** Tiene compañías de Por Pago: sus trabajos y cobros se hacen allá */
  payCompanies: boolean
  openJob: GuideOpenJob
  /**
   * La app lleva lo que le pagan: Por Pago siempre; por hora, si alguna
   * compañía lo anota (por periodo o en cada trabajo). Si no, no hay nivel de cobro.
   */
  tracksPay: boolean
}

export interface GuideStep {
  id: GuideStepId
  title: string
  /** Título del festejo al completarlo */
  doneTitle: string
  /** Una línea: qué hacer */
  hint: string
  /** Al completarlo: para qué le sirve */
  reward: string
}

/** Elemento que se señala (atributo `data-guide`) y qué decirle */
export interface GuideTarget {
  id: string
  text: string
}

/** Dónde se hace un nivel: la página y lo que se señala, en el orden en que aparece */
export interface GuideRoute {
  href: string
  targets: readonly GuideTarget[]
}

/** Cómo le pagan: por hora (Por Hora) o por viaje, día o % (Por Pago) */
export type GuideMode = 'hourly' | 'payment'

const STEPS: Record<GuideStepId, GuideStep> = {
  company: {
    id: 'company',
    title: 'Tu compañía',
    doneTitle: '¡Tu compañía está lista!',
    hint: '¿Para quién trabajas y cómo te pagan?',
    reward: 'Cada trabajo se calcula con la tarifa de tu compañía.',
  },
  vehicle: {
    id: 'vehicle',
    title: 'Tu vehículo',
    doneTitle: '¡Tu vehículo está listo!',
    hint: 'Registra tu carro y cuántos galones le caben.',
    reward: 'La app ya sabe cuánto le cabe a tu tanque.',
  },
  fuel: {
    id: 'fuel',
    title: 'Tanque lleno',
    doneTitle: '¡Primer ticket guardado!',
    hint: 'Llena el tanque y escanea el ticket.',
    reward: 'Desde este ticket empieza a contar tu gasolina.',
  },
  job: {
    id: 'job',
    title: 'Primer trabajo',
    doneTitle: '¡Primer trabajo anotado!',
    hint: 'Anota tu primer trabajo.',
    reward: 'Ya ves cuánto ganaste y a cuánto te sale la hora.',
  },
  fuelCycle: {
    id: 'fuelCycle',
    title: '¿Cuánto gastaste?',
    doneTitle: '¡Ya ves tu gasolina!',
    hint: 'Vuelve a llenar y mira la gasolina de cada trabajo.',
    reward: 'Ya sabes cuánto te costó la gasolina de cada trabajo.',
  },
  paid: {
    id: 'paid',
    title: 'Me pagaron',
    doneTitle: '¡Cobrado!',
    hint: 'Anota cuando te paguen.',
    reward: 'Así siempre sabes quién te debe y cuánto.',
  },
}

/** Quien maneja aprende también el vehículo y la gasolina */
const DRIVING_ORDER: readonly GuideStepId[] = ['company', 'vehicle', 'fuel', 'job', 'fuelCycle', 'paid']
const BASIC_ORDER: readonly GuideStepId[] = ['company', 'job', 'paid']

/** Los niveles de su oficio; null si todavía no dijo a qué se dedica */
export function guideStepsFor(workType: WorkType | null, tracksPay = true): GuideStep[] | null {
  const work = workProfileOf(workType)
  if (!work) return null
  return (work.driving ? DRIVING_ORDER : BASIC_ORDER)
    .filter(id => tracksPay || id !== 'paid')
    .map(id => STEPS[id])
}

/** El primer nivel sin hacer (null: completó el camino) */
export function currentGuideStep(steps: readonly GuideStep[], done: GuideProgress['done']): GuideStep | null {
  return steps.find(step => !done[step.id]) ?? null
}

/** Qué le falta al primer trabajo para que cuente */
const OPEN_JOB_HINTS: Record<Exclude<GuideOpenJob, null>, string> = {
  running: 'Cuando termines, detén el cronómetro.',
  open: 'Ciérralo cuando termines para que cuente.',
}

/** La misión que sigue, con lo que le falta si ya empezó su primer trabajo */
export function guideMission(steps: readonly GuideStep[], progress: GuideProgress): GuideStep | null {
  const step = currentGuideStep(steps, progress.done)
  if (step?.id !== 'job' || !progress.openJob) return step
  return { ...step, hint: OPEN_JOB_HINTS[progress.openJob] }
}

export function guideDoneCount(steps: readonly GuideStep[], done: GuideProgress['done']): number {
  return steps.filter(step => done[step.id]).length
}

/** Dónde lleva sus trabajos: Por Pago si ya tiene compañías allá o así trabaja su oficio */
export function guideModeOf(progress: GuideProgress | null, workType: WorkType | null): GuideMode {
  if (progress?.payCompanies) return 'payment'
  return workProfileOf(workType)?.mainMode === 'payment' ? 'payment' : 'hourly'
}

/** La tarjeta de la misión (inicio, Por Pago y Por Hora) */
export const GUIDE_MISSION_TARGET = 'guide-mission'

function fuelTargets(text: string): GuideTarget[] {
  return [
    { id: 'tab-fuel', text: 'Toca Gasolina.' },
    { id: 'fuel-scan', text },
  ]
}

/** Después de anotarlo: abrir el trabajo y cerrarlo (recién entonces cuenta) */
const CLOSE_JOB_TARGETS: readonly GuideTarget[] = [
  { id: 'job-open', text: 'Toca tu trabajo.' },
  { id: 'job-close', text: 'Cuando termines, ciérralo aquí: así cuenta en lo que ganaste.' },
]

/** Página y elementos que se señalan para su primer trabajo, según cómo vaya */
function jobRoute(mode: GuideMode, openJob: GuideOpenJob): GuideRoute {
  if (mode === 'hourly') {
    return {
      href: '/mode-select',
      targets: [
        { id: 'hourly-company', text: 'Toca tu compañía.' },
        openJob === 'running'
          ? { id: 'job-stop', text: 'Cuando termines tu turno, toca Detener.' }
          : { id: 'hourly-start', text: 'Toca aquí cuando empieces tu turno.' },
      ],
    }
  }
  let first: GuideTarget = { id: 'add-job', text: 'Toca aquí para anotar tu primer trabajo.' }
  if (openJob === 'running') first = { id: 'job-stop', text: 'Cuando termines, toca aquí y anota el pago.' }
  else if (openJob === 'open') first = { id: 'tab-jobs', text: 'Toca Trabajos.' }
  return { href: '/dashboard/payment', targets: [first, ...CLOSE_JOB_TARGETS] }
}

/** Página y elementos que se señalan para hacer un nivel */
export function guideRoute(step: GuideStepId, mode: GuideMode, openJob: GuideOpenJob = null): GuideRoute {
  switch (step) {
    case 'company':
      return mode === 'payment'
        ? { href: '/dashboard/payment', targets: [{ id: 'pay-company-add', text: 'Toca aquí y crea la compañía que te paga.' }] }
        : {
            href: '/mode-select',
            targets: [
              { id: 'hourly-companies', text: 'Toca Configurar.' },
              { id: 'company-edit', text: 'Toca tu compañía: ponle su nombre y tu tarifa por hora.' },
            ],
          }
    case 'vehicle':
      return { href: '/settings', targets: [{ id: 'vehicle', text: 'Toca aquí y registra tu carro.' }] }
    case 'fuel':
      return { href: '/dashboard/payment', targets: fuelTargets('Cuando llenes el tanque, escanea el ticket aquí.') }
    case 'fuelCycle':
      return { href: '/dashboard/payment', targets: fuelTargets('La próxima vez que llenes, escanea el ticket: la app reparte la gasolina entre tus trabajos.') }
    case 'job':
      return jobRoute(mode, openJob)
    case 'paid':
      return mode === 'payment'
        ? {
            href: '/dashboard/payment',
            targets: [
              { id: 'tab-collect', text: 'Toca Cobros: aquí ves lo que te deben.' },
              { id: 'fare-paid', text: 'Cuando te paguen, toca Me pagaron y toma la foto del reporte.' },
              { id: 'collect-mark', text: 'Cuando te paguen, toca aquí y toma la foto del reporte o del depósito.' },
            ],
          }
        : {
            href: '/mode-select',
            targets: [
              { id: 'hourly-company', text: 'Toca tu compañía.' },
              { id: 'hourly-tab-weeks', text: 'Toca aquí: ves lo que te toca cobrar.' },
              { id: 'week-open', text: 'Toca el periodo que te pagaron.' },
              // Compañías que anotan el pago en cada trabajo
              { id: 'week-job', text: 'Toca el trabajo que te pagaron.' },
              { id: 'entry-edit', text: 'Toca Editar en el trabajo que te pagaron.' },
              { id: 'entry-amounts', text: 'Toca aquí para anotar lo que te pagó la empresa.' },
              { id: 'entry-save', text: 'Pon en Pagado lo que te pagó la empresa: se guarda solo al cerrar.' },
              // Compañías que anotan el pago por periodo
              { id: 'week-paid', text: 'Cuando te paguen, toca aquí.' },
              { id: 'week-pay-save', text: 'Pon cuánto te pagaron, toma la foto del talonario y guarda.' },
            ],
          }
  }
}

/** Lo que se guarda en el teléfono de cada persona */
export interface GuideStore {
  /** Ya vio la bienvenida */
  welcomed: boolean
  /** Escondió la guía (se vuelve a abrir en Configuración) */
  hidden: boolean
  /** Niveles ya festejados; null = todavía no se ha revisado nada */
  seen: GuideStepId[] | null
}

export const EMPTY_GUIDE_STORE: GuideStore = { welcomed: false, hidden: false, seen: null }

export interface GuideReview {
  store: GuideStore
  /** Mostrar la bienvenida */
  welcome: boolean
  /** Nivel recién completado que se festeja */
  completed: GuideStep | null
}

/**
 * Compara lo que dice el servidor con lo ya festejado. La primera vez solo se
 * anota lo que ya hizo (nada de festejos de golpe) y, si le falta algo, se le
 * da la bienvenida. Después se festeja cada nivel nuevo (el primero en orden si
 * llegan varios juntos).
 */
export function reviewGuide(store: GuideStore, steps: readonly GuideStep[], progress: GuideProgress): GuideReview {
  const doneIds = steps.filter(step => progress.done[step.id]).map(step => step.id)
  const complete = doneIds.length === steps.length
  if (store.seen === null) {
    return {
      store: { ...store, seen: doneIds },
      welcome: !store.welcomed && !store.hidden && !complete,
      completed: null,
    }
  }
  const seen = store.seen
  const fresh = doneIds.filter(id => !seen.includes(id))
  if (fresh.length === 0) return { store, welcome: false, completed: null }
  return {
    store: { ...store, seen: [...seen, ...fresh] },
    welcome: false,
    completed: store.hidden ? null : steps.find(step => fresh.includes(step.id)) ?? null,
  }
}
