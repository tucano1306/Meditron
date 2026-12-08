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
const APP_TABS_LIST = "mb-5 flex h-auto w-full gap-0.5 rounded-2xl border border-ink/[0.06] bg-white p-1 shadow-sm"

/**
 * Pestaña de las pantallas principales: el ícono va en su color y la elegida se
 * pinta con el degradado de marca. El color va en `appTabColor`.
 */
const APP_TAB_TRIGGER =
  "relative min-w-0 flex-1 flex flex-col items-center gap-1 rounded-xl border-0 px-0 py-2.5 min-h-[56px] text-[11px] max-[389px]:text-[10px] font-medium tracking-tight text-ink-2 transition-all duration-200 touch-manipulation hover:bg-ink/[0.04] [&>span]:max-w-full [&>span]:truncate [&_svg]:h-[18px] [&_svg]:w-[18px] [&_svg]:flex-shrink-0 [&_svg]:text-[color:var(--tab)] data-[state=active]:bg-brand-gradient data-[state=active]:font-semibold data-[state=active]:text-white data-[state=active]:shadow-hero [&_svg]:data-[state=active]:text-white"

/** Color del ícono de una pestaña (APP_TAB_TRIGGER) */
function appTabColor(color: string): React.CSSProperties {
  return { "--tab": color } as React.CSSProperties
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

export { Tabs, TabsList, TabsTrigger, TabsContent, APP_TABS_LIST, APP_TAB_TRIGGER, appTabColor, SECTION_COLORS }
