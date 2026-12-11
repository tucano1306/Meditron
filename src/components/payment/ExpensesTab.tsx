'use client'

import { useState } from 'react'
import type { PaymentJob } from '@/lib/payment-jobs'
import { Segmented } from '../fare/shared'
import { PersonalExpensesPanel } from './PersonalExpensesPanel'
import { TripExpensesPanel } from './TripExpensesPanel'

// Pestaña Gastos de Por Pago: los del viaje (tolls, parking y misceláneos de
// cada trabajo) o los personales (fuera de los trabajos).

type Kind = 'trip' | 'personal'

const KINDS: readonly { value: Kind; label: string }[] = [
  { value: 'trip', label: 'Del viaje' },
  { value: 'personal', label: 'Personales' },
]

interface ExpensesTabProps {
  readonly refreshKey: number
  readonly onOpen: (job: PaymentJob) => void
  readonly onChanged: (message: string) => void
}

export function ExpensesTab({ refreshKey, onOpen, onChanged }: ExpensesTabProps) {
  const [kind, setKind] = useState<Kind>('trip')
  return (
    <div className="space-y-4">
      <Segmented label="Qué gastos ver" value={kind} options={KINDS} onChange={setKind} />
      {kind === 'trip'
        ? <TripExpensesPanel refreshKey={refreshKey} onOpen={onOpen} onChanged={onChanged} />
        : <PersonalExpensesPanel refreshKey={refreshKey} onChanged={onChanged} />}
    </div>
  )
}
