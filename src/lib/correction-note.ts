// La nota de una corrección pendiente lleva delante cuándo se escribió:
// "[19 dic 2026, 10:30 AM] Pagaron la hora a $25".

export function correctionNote(text: string, now = new Date()): string {
  const stamp = now.toLocaleDateString('es-US', {
    timeZone: 'America/New_York',
    month: 'short', day: 'numeric', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
  const clean = text.trim()
  return clean ? `[${stamp}] ${clean}` : `[${stamp}]`
}
