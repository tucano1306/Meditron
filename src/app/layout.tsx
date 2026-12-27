import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AuthProvider } from "@/components/providers/AuthProvider";
import { GuideProvider } from "@/components/guide/GuideProvider";
import { AppSplash } from "@/components/brand/AppSplash";
import { NoticeHost } from "@/components/ui/SaveNotice";
import { ClientHistoryHost } from "@/components/history/ClientHistoryHost";
import { JobAlertScreen } from "@/components/dispatch/JobAlertScreen";
import { PreferencesHost } from "@/components/providers/PreferencesHost";
import { PREFERENCES_SCRIPT, THEME_COLORS } from "@/lib/preferences";
import "./globals.css";
import "./theme-colors.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Meditron - Control de Tiempo",
  description: "Aplicación para calcular horas de trabajo y pagos",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Meditron",
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: "/icons/logo.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: { url: "/icons/apple-touch-icon.png", sizes: "180x180" },
  },
};

export const viewport: Viewport = {
  themeColor: THEME_COLORS.light,
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // La clase del modo oscuro y el idioma los pone PREFERENCES_SCRIPT antes de pintar.
    // translate="no" y el meta de Google: el traductor de Chrome no la toca. La app ya
    // trae su inglés (src/lib/i18n/dom.ts); los dos a la vez se pisan y repiten textos
    // ("Good evening, Pedro, Pedro") o mezclan los idiomas.
    <html lang="es" translate="no" suppressHydrationWarning>
      <head>
        <meta name="google" content="notranslate" />
        <script dangerouslySetInnerHTML={{ __html: PREFERENCES_SCRIPT }} />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <AppSplash />
        <AuthProvider>
          <GuideProvider>{children}</GuideProvider>
        </AuthProvider>
        <NoticeHost />
        <ClientHistoryHost />
        <JobAlertScreen />
        <PreferencesHost />
      </body>
    </html>
  );
}
