import type React from "react"
import type { Metadata } from "next"
import { headers } from "next/headers"
// The fonts are kept in the repo (app/fonts/README.md): a build never calls Google Fonts, whose answers broke builds.
import localFont from "next/font/local"
import "./globals.css"
import "./lcapix.css"
import "./ds.css"
// V1's look on V2, on top of ds.css (research/v2/redesign/v1-look/LOOK-PORT.md).
import "./look.css"
import { ThemeProvider } from "@/components/theme-provider"
import { GlobalCommandPalette } from "@/components/global/command-palette"
import { ShortcutHelp } from "@/components/global/shortcut-help"
import { RouteProgress } from "@/components/global/route-progress"
import { ScrollProgress } from "@/components/global/scroll-progress"
import { Toaster } from "@/components/ui/sonner"

const interTight = localFont({
  src: [{ path: "./fonts/inter-tight-latin-400-800.woff2", weight: "400 800", style: "normal" }],
  // The same family name Google's loader gave it: ds.css and lcapix.css also name the fonts directly.
  declarations: [{ prop: "font-family", value: "'Inter Tight'" }],
  display: "swap",
  variable: "--font-sans",
})

const plexMono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-latin-400.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-mono-latin-500.woff2", weight: "500", style: "normal" },
    { path: "./fonts/ibm-plex-mono-latin-600.woff2", weight: "600", style: "normal" },
  ],
  declarations: [{ prop: "font-family", value: "'IBM Plex Mono'" }],
  display: "swap",
  variable: "--font-mono",
})

export const metadata: Metadata = {
  // Fault 1 (doc 14, R0): the tab names the product plainly, and the description claims nothing the app does not do.
  title: "LCAPIX: cost and carbon for your plant",
  description: "What each product a plant makes costs and emits, from the files the plant already keeps.",
  generator: "LCAPIX v3",
}

// R6.10 (doc 15, SECURITY_PLAN S9): every page is rendered for its request, with that request's script nonce (set by
// middleware.ts). Reading the headers here is what makes each page render per request; the theme's own inline script
// carries the nonce, and Next.js puts it on its scripts itself.
export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined
  return (
    <html
      lang="en"
      className={`${interTight.variable} ${plexMono.variable}`}
      suppressHydrationWarning
    >
      <body className="font-sans antialiased bg-background text-on-surface" suppressHydrationWarning>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} themes={["light", "dark", "high-contrast"]} nonce={nonce}>
          <RouteProgress />
          <ScrollProgress />
          {children}
          <GlobalCommandPalette />
          <ShortcutHelp />
          {/* The one toast container: every toast() call in the app renders here. */}
          <Toaster position="bottom-right" closeButton />
        </ThemeProvider>
      </body>
    </html>
  )
}
