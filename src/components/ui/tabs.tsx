"use client"

import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"
import { cn } from "@/lib/utils"

const Tabs = TabsPrimitive.Root

const TabsList = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn(
      "inline-flex h-auto sm:h-12 items-center justify-center rounded-lg bg-gray-100 p-1 w-full",
      className
    )}
    {...props}
  />
))
TabsList.displayName = TabsPrimitive.List.displayName

const TabsTrigger = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "inline-flex items-center justify-center whitespace-nowrap rounded-md px-2 sm:px-4 py-2 text-xs sm:text-sm font-medium ring-offset-white transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-white data-[state=active]:text-blue-600 data-[state=active]:shadow-sm touch-manipulation",
      className
    )}
    {...props}
  />
))
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

const TabsContent = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn(
      "mt-3 sm:mt-4 ring-offset-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
      className
    )}
    {...props}
  />
))
TabsContent.displayName = TabsPrimitive.Content.displayName

/** Barra de pestañas de las pantallas principales (Por Hora y Por Pago) */
const APP_TABS_LIST =
  "mb-5 flex h-auto w-full gap-0.5 rounded-2xl border border-ink/[0.07] bg-white p-1 shadow-[0_6px_18px_-8px_rgb(30_20_90/0.25),0_1px_2px_rgb(0_0_0/0.05)]"

/**
 * Pestaña de las pantallas principales: el dibujo va en una ficha teñida del
 * color de su sección (`appTabColor`) y la elegida se pinta con el degradado de
 * marca. Lo de adentro lo pone `AppTabContent`.
 */
const APP_TAB_TRIGGER =
  "relative min-w-0 flex-1 flex flex-col items-center gap-1 rounded-xl border-0 px-0 pb-1.5 pt-2 text-[11px] max-[389px]:text-[10px] font-semibold tracking-tight text-ink transition-all duration-200 touch-manipulation hover:bg-ink/[0.04] data-[state=active]:bg-brand-gradient data-[state=active]:text-white data-[state=active]:shadow-hero"

/** Color de una pestaña (APP_TAB_TRIGGER), en #rrggbb: tiñe la ficha de su ícono */
function appTabColor(color: string): React.CSSProperties {
  return { "--tab-soft": `${color}29`, "--tab-ring": `${color}3d`, "--tab-glow": `${color}66` } as React.CSSProperties
}

/** Lo de adentro de una pestaña principal: el ícono en su ficha, el nombre y, si hay, cuántos esperan */
function AppTabContent({ icon, label, count }: { icon: React.ReactNode; label: string; count?: number }) {
  return (
    <>
      {/* El color y la luz de la ficha están en globals.css (.app-tab-tile) */}
      <span className="app-tab-tile flex h-10 w-10 shrink-0 items-center justify-center rounded-xl max-[389px]:h-9 max-[389px]:w-9 [&>svg]:h-[30px] [&>svg]:w-[30px] max-[389px]:[&>svg]:h-[27px] max-[389px]:[&>svg]:w-[27px]">
        {icon}
      </span>
      <span className="max-w-full truncate">{label}</span>
      {/* En la esquina de la ficha; va después del nombre para que se lea «Cobros 44» */}
      {!!count && (
        <span className="absolute left-[calc(50%+4px)] top-0.5 min-w-[18px] rounded-full bg-amber-500 px-1 text-center text-[10px] font-bold leading-[18px] text-white ring-2 ring-white dark:ring-[rgb(var(--surface))]">
          {count}
        </span>
      )}
    </>
  )
}

/** Colores de las secciones: cada una tiene el suyo en las pestañas y en sus íconos */
const SECTION_COLORS = {
  jobs: "#5b3df5",
  collect: "#f59e0b",
  insights: "#0ea5e9",
  search: "#64748b",
  fuel: "#f97316",
  expenses: "#ec4899",
  tips: "#10b981",
  today: "#0ea5e9",
  weeks: "#5b3df5",
  add: "#10b981",
} as const

export { Tabs, TabsList, TabsTrigger, TabsContent, APP_TABS_LIST, APP_TAB_TRIGGER, AppTabContent, appTabColor, SECTION_COLORS }
