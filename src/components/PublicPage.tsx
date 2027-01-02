import type { ReactNode } from 'react'
import Link from 'next/link'

// Las páginas públicas de texto (sin entrar a la cuenta): /privacidad y
// /terminos. Google y Microsoft las piden para la página del permiso.

export const PUBLIC_LINK = 'font-semibold text-brand underline'

export function Part({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-[17px] font-bold text-ink">{title}</h2>
      <div className="space-y-2 text-[15px] leading-relaxed text-ink-2">{children}</div>
    </section>
  )
}

interface PublicPageProps {
  readonly icon: ReactNode
  readonly title: string
  /** "Actualizada el 2 de enero de 2027" */
  readonly updated: string
  readonly intro: string
  /** La otra página */
  readonly other: { readonly href: string; readonly label: string }
  readonly children: ReactNode
}

export function PublicPage({ icon, title, updated, intro, other, children }: PublicPageProps) {
  return (
    <main className="min-h-[100dvh] bg-white px-5 py-8">
      <article className="mx-auto max-w-[680px] space-y-7">
        <header className="space-y-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand text-white [&_svg]:h-5 [&_svg]:w-5">{icon}</span>
          <h1 className="text-[26px] font-bold leading-tight text-ink">{title}</h1>
          <p className="text-[13px] text-ink-3">{updated}</p>
          <p className="text-[15px] leading-relaxed text-ink-2">{intro}</p>
        </header>

        {children}

        <p className="flex flex-wrap gap-x-5 gap-y-2 border-t border-ink/[0.09] pt-5 text-[13px]">
          <Link href="/" className={PUBLIC_LINK}>Volver a Meditron</Link>
          <Link href={other.href} className={PUBLIC_LINK}>{other.label}</Link>
        </p>
      </article>
    </main>
  )
}
