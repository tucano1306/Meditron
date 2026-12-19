// El número de trabajo (Conf#) es lo que se compara con el reporte de la
// compañía: se ve igual en todas las pantallas, grande y con las cifras separadas.

const SIZE = {
  /** Dentro de una etiqueta pequeña */
  sm: 'text-[14px]',
  /** En las listas y tarjetas */
  md: 'text-[17px]',
  /** Encabezado del trabajo abierto */
  lg: 'text-[22px]',
}

/** Cifras de ancho fijo, para leerlas una por una */
const DIGITS = 'font-[family-name:var(--font-geist-mono)] font-bold tracking-wide'

/** El campo donde se escribe el número. `[&&]:!` gana a los 16px que globals.css fija en los campos del teléfono */
export const JOB_NUMBER_INPUT = `${DIGITS} [&&]:!text-[18px] placeholder:text-[14px] placeholder:font-normal placeholder:tracking-normal`

interface JobNumberProps {
  readonly value: string
  readonly size?: keyof typeof SIZE
  /** Sin el # cuando la etiqueta de al lado ya lo dice */
  readonly hash?: boolean
  readonly className?: string
}

export function JobNumber({ value, size = 'md', hash = true, className = '' }: JobNumberProps) {
  return (
    <span className={`normal-case leading-tight [overflow-wrap:anywhere] ${DIGITS} ${SIZE[size]} ${className}`}>
      {hash && '#'}{value.replace(/^#/, '')}
    </span>
  )
}
