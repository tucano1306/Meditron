// Invitar a alguien a crear su propia cuenta: un enlace al registro que ya
// trae su tipo de trabajo elegido. Cada cuenta es independiente; el enlace no
// comparte ni liga ningún dato de quien invita.

import { isWorkType, type WorkType } from './work-profiles'

/** Parámetro del registro con el tipo de trabajo de la invitación */
export const INVITE_PARAM = 'perfil'

/** Enlace de invitación al registro, p. ej. https://app/register?perfil=driver */
export function inviteUrl(origin: string, workType: WorkType): string {
  const url = new URL('/register', origin)
  url.searchParams.set(INVITE_PARAM, workType)
  return url.toString()
}

/** Tipo de trabajo que trae una invitación (null si no trae uno válido) */
export function invitedWorkType(value: string | null | undefined): WorkType | null {
  return isWorkType(value) ? value : null
}

/** Mensaje para mandar por WhatsApp o SMS (sin el enlace) */
export const DRIVER_INVITE_TEXT =
  'Te invito a Meditron: ahí llevo mis trabajos, cobros, millas y gasolina. Crea tu cuenta gratis; lo que anotes es solo tuyo.'

export function driverInviteMessage(url: string): string {
  return `${DRIVER_INVITE_TEXT}\n${url}`
}
