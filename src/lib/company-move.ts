// Un trabajo pasa a otra compañía solo a propósito: la app manda `moveCompany`
// cuando eliges «Cambiar» (o «Mover») y lo confirmas. Sin eso el servidor no lo
// cambia, para que ni un toque de más ni una versión vieja de la app guardada en
// el teléfono mezcle la información de una compañía con la de otra.

/** El cambio de compañía viene de elegirlo a propósito */
export const movesOnPurpose = (body: Record<string, unknown> | null | undefined): boolean => body?.moveCompany === true

const stays = (company: string | null | undefined) => (company ? `sigue en ${company}` : 'sigue sin compañía')

/** Pasó a otra compañía sin que se eligiera */
export const moveNotChosen = (company: string | null | undefined): string =>
  `El trabajo ${stays(company)}: no se cambió de compañía. Si quieres pasarlo a otra, cierra y abre la app y toca «Cambiar» en la tarjeta Compañía.`

/** El trabajo en curso pasó a otra compañía sin que se eligiera */
export const runningMoveNotChosen = (company: string | null | undefined): string =>
  `El trabajo en curso ${stays(company)}: no se cambió de compañía. Si quieres pasarlo a otra, cierra y abre la app y vuelve a elegirla.`
