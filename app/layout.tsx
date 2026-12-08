import type React from "react"
import type { Metadata } from "next"
import { Inter_Tight, IBM_Plex_Mono } from "next/font/google"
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

const interTight = Inter_Tight({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-sans",
  weight: ["400", "500", "600", "700", "800"],
})

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-mono",
  weight: ["400", "500", "600"],
})

export const metadata: Metadata = {
  // Fault 1 (doc 14, R0): the tab names the product plainly, and the description claims nothing the app does not do.
  title: "LCAPIX: cost and carbon for your plant",
  description: "What each product a plant makes costs and emits, from the files the plant already keeps.",
  generator: "LCAPIX v3",
}

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${interTight.variable} ${plexMono.variable}`}
      suppressHydrationWarning
    >
      <body className="font-sans antialiased bg-background text-on-surface" suppressHydrationWarning>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} themes={["light", "dark", "high-contrast"]}>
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
