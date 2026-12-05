'use client'

import { offersDrivingTools } from '@/lib/work-profiles'
import { useProfile } from '@/hooks/useProfile'
import { QuickMoneyTile, useQuickSave } from './QuickMoneyTile'

// Propina de un turno de Por Hora: se toca, se escribe y se guarda sola.
// Va aparte de lo que paga la compañía (no cambia horas, overtime, lo que te
// deben ni los reportes); solo se suma al ver lo ganado "con propinas".

async function patchTip(id: string, tip: number): Promise<void> {
  const res = await fetch(`/api/entries?id=${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tip }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success) throw new Error(json?.error || 'No se pudo guardar')
}

interface EntryTipCardProps {
  readonly entryId: string
  readonly tip: number
  /** Se guardó: refrescar el turno y los totales */
  readonly onSaved: () => void
}

export function EntryTipCard({ entryId, tip, onSaved }: EntryTipCardProps) {
  const profile = useProfile()
  const drives = !profile || offersDrivingTools(profile.workType)
  const label = drives ? 'Propina en cash' : 'Propina'

  const quick = useQuickSave<'tip', void>({
    server: { tip },
    send: (_key, value) => patchTip(entryId, value),
    onSaved: () => onSaved(),
    cheerKey: 'tip',
  })

  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50 p-3">
      <QuickMoneyTile
        label={label}
        value={quick.valueOf('tip')}
        state={quick.stateOf('tip')}
        readOnly={false}
        cheer
        burst={quick.burstOf('tip')}
        onCommit={value => quick.save('tip', value)}
      />
      <p className="mt-2 text-[11px] leading-snug text-gray-500">Aparte de lo que paga la compañía: no cambia lo que te deben ni los reportes.</p>
      {quick.error && <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">{quick.error}</p>}
    </div>
  )
}
