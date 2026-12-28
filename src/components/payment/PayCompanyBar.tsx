'use client'

import { Building2, HandCoins, Plus, Settings2, TimerOff } from 'lucide-react'
import { describePay, type PayCompany } from '@/lib/pay-companies'
import { PAY_ACCENT } from './shared'
import { shownColor } from '@/lib/display'
import { useLongPress } from '@/hooks/useLongPress'

// Para quién es el trabajo: las compañías del modo por pago en fichas que se
// tocan. La elegida decide cuánto se anota al terminar (por día o por trabajo).
// Siempre hay una elegida, y tocarla otra vez abre su configuración. "Sin
// compañía" solo aparece en un trabajo de antes que se empezó sin compañía
// (para que se vea tal cual y se le pueda poner una).
// Mantener presionada una ficha abre su menú: configurarla o borrarla.

interface PayCompanyBarProps {
  /** null mientras cargan */
  readonly companies: PayCompany[] | null
  readonly value: string | null
  readonly onChange: (companyId: string | null) => void
  readonly onManage: () => void
  readonly onAdd: () => void
  /** Abre la configuración de una compañía */
  readonly onEdit: (companyId: string) => void
  /** Mantener presionada una ficha: su menú (configurar o borrar) */
  readonly onMenu?: (companyId: string) => void
  /** Hay un trabajo en curso: la ficha cambia la compañía de ese trabajo */
  readonly running?: boolean
  readonly disabled?: boolean
}

export function PayCompanyBar({ companies, value, onChange, onManage, onAdd, onEdit, onMenu, running = false, disabled = false }: PayCompanyBarProps) {
  if (companies === null) {
    return <div className="h-[58px] animate-pulse rounded-xl bg-ink/[0.04]" />
  }

  const visible = companies.filter(c => !c.archived || c.id === value)
  if (visible.length === 0) {
    return (
      <button
        type="button"
        data-guide="pay-company-add"
        onClick={onAdd}
        className="group flex w-full items-center gap-3 rounded-xl border border-dashed border-ink/[0.2] px-3 py-2.5 text-left transition-colors hover:border-brand/[0.5] hover:bg-brand/[0.04] touch-manipulation"
      >
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-brand/[0.1]" style={{ color: PAY_ACCENT }}>
          <Building2 className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold text-ink">Agregar compañía</span>
          <span className="block truncate text-[11px] text-ink-2">¿Te pagan por día o por trabajo? El pago se anota solo</span>
        </span>
        <Plus className="h-4 w-4 flex-shrink-0 text-ink-3 transition-colors group-hover:text-brand" />
      </button>
    )
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">
          {running ? 'Trabajando para' : '¿Para quién trabajas?'}
        </span>
        <button
          type="button"
          onClick={onManage}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold text-ink transition-colors hover:bg-ink/[0.08] touch-manipulation"
        >
          <Settings2 className="h-3.5 w-3.5" /> Compañías
        </button>
      </div>
      <div className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="radiogroup" aria-label="Compañía del trabajo">
        {visible.map(company => (
          <CompanyChip
            key={company.id}
            company={company}
            active={value === company.id}
            disabled={disabled}
            onTap={() => (value === company.id ? onEdit(company.id) : onChange(company.id))}
            onHold={onMenu ? () => onMenu(company.id) : undefined}
          />
        ))}
        {value === null && (
          <span role="radio" aria-checked className={chipClass(true)}>
            <span className="text-[13px] font-semibold">Sin compañía</span>
            <span className="mt-0.5 text-[11px] text-white/70">Toca una para ponérsela</span>
          </span>
        )}
        <button
          type="button"
          data-guide="pay-company-add"
          onClick={onAdd}
          aria-label="Agregar compañía"
          className="flex w-12 flex-shrink-0 items-center justify-center rounded-xl border border-dashed border-ink/[0.2] text-ink-3 transition-colors hover:border-brand hover:text-brand touch-manipulation"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}

const chipClass = (active: boolean) =>
  `flex min-w-[118px] max-w-[190px] flex-shrink-0 snap-start flex-col items-start rounded-xl border px-3 py-2 text-left transition-all touch-manipulation active:scale-[0.98] disabled:opacity-60 ${
    active ? 'border-transparent bg-brand-gradient text-white shadow-sm' : 'border-ink/[0.14] bg-white text-ink hover:bg-ink/[0.04]'
  }`

/** Una compañía: tocarla la elige (o la configura si ya es la elegida); mantenerla presionada abre su menú */
function CompanyChip({ company, active, disabled, onTap, onHold }: {
  readonly company: PayCompany
  readonly active: boolean
  readonly disabled: boolean
  readonly onTap: () => void
  readonly onHold: (() => void) | undefined
}) {
  const press = useLongPress(onHold)
  let hint: string | undefined
  if (active) hint = onHold ? 'Toca para configurar. Mantén presionada para borrarla' : 'Toca para configurar'
  else if (onHold) hint = 'Mantén presionada para configurarla o borrarla'
  // select-none y sin callout: al mantener presionado no se selecciona el texto ni sale el menú del navegador
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-label={active ? `${company.name}: configurar` : undefined}
      title={hint}
      disabled={disabled}
      onClick={onTap}
      {...press}
      className={`group select-none [-webkit-touch-callout:none] ${chipClass(active)}`}
    >
      <span className="flex w-full items-center gap-1.5">
        <span className="h-2.5 w-2.5 flex-shrink-0 rounded-full ring-2 ring-white/60" style={{ backgroundColor: shownColor(company.color) }} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{company.name}</span>
        {active && (
          <span className="-mr-1 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-white/10 text-white/80 transition-colors group-hover:bg-white/20 group-hover:text-white">
            <Settings2 className="h-3 w-3" />
          </span>
        )}
      </span>
      <span className={`mt-0.5 flex w-full items-center gap-1 text-[11px] tabular-nums ${active ? 'text-white/70' : 'text-ink-2'}`}>
        {company.payType === 'daily_total'
          ? <HandCoins className="h-3 w-3 flex-shrink-0" aria-hidden />
          : !company.timerEnabled && <TimerOff className="h-3 w-3 flex-shrink-0" aria-label="Sin cronómetro" />}
        <span className="truncate">{describePay(company)}</span>
      </span>
    </button>
  )
}
