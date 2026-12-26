'use client'

import { JobWindow, type JobWindowProps } from '../JobWindow'

// Uno de tus trabajos, de cualquiera de los dos modos, abierto encima de la
// revisión del reporte: se mira o se corrige y al cerrarlo sigues donde ibas.

export type { JobRef } from '../JobWindow'

export function ReportJobWindow(props: Omit<JobWindowProps, 'fromReport'>) {
  return <JobWindow {...props} fromReport />
}
