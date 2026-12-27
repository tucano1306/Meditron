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

/** Barra de pestañas de las pantallas principales (Por Hora y Por Pago): sobre
 *  el fondo, sin caja alrededor (estilo «Fintech moderna») */
const APP_TABS_LIST =
  "mb-5 flex h-auto w-full gap-0.5 bg-transparent p-0"

/**
 * Pestaña de las pantallas principales: el dibujo de línea va en una ficha
 * teñida del color de su sección (`appTabColor`); en la elegida la ficha se
 * pinta de índigo y el nombre va en índigo. Lo de adentro lo pone `AppTabContent`.
 */
const APP_TAB_TRIGGER =
  "relative min-w-0 flex-1 flex flex-col items-center gap-1.5 rounded-xl border-0 px-0 pb-1 pt-1.5 text-[11px] max-[389px]:text-[10px] font-medium tracking-tight text-ink-2 transition-colors duration-200 touch-manipulation data-[state=active]:bg-transparent data-[state=active]:font-bold data-[state=active]:text-brand data-[state=active]:shadow-none dark:data-[state=active]:text-[#a092ff]"

/** Color de una pestaña (APP_TAB_TRIGGER), en #rrggbb: tiñe la ficha de su ícono
 *  y pinta el dibujo (más oscuro en claro y más claro en oscuro, para que se lea) */
function appTabColor(color: string): React.CSSProperties {
  return {
    "--tab-soft": `${color}29`,
    "--tab-ink": `color-mix(in srgb, ${color} 72%, #000)`,
    "--tab-ink-dark": `color-mix(in srgb, ${color} 62%, #fff)`,
  } as React.CSSProperties
}

/** Lo de adentro de una pestaña principal: el ícono en su ficha, el nombre y, si hay, cuántos esperan */
function AppTabContent({ icon, label, count }: { icon: React.ReactNode; label: string; count?: number }) {
  return (
    <>
      {/* El color de la ficha y del dibujo está en globals.css (.app-tab-tile) */}
      <span className="app-tab-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] max-[389px]:h-10 max-[389px]:w-10 [&>svg]:h-[22px] [&>svg]:w-[22px] max-[389px]:[&>svg]:h-5 max-[389px]:[&>svg]:w-5">
        {icon}
      </span>
      <span className="max-w-full truncate">{label}</span>
      {/* En la esquina de la ficha; va después del nombre para que se lea «Cobros 44» */}
      {!!count && (
        <span className="absolute left-[calc(50%+8px)] top-0 min-w-[19px] rounded-full bg-[#b45309] px-1 text-center text-[10px] font-bold leading-[19px] text-white ring-2 ring-[rgb(var(--canvas))]">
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
