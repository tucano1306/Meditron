'use client'

import { useEffect, useState } from 'react'

/** La hora del teléfono (ms), al día cada `intervalMs` */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}
