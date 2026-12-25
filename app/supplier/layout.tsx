import type { Metadata } from 'next'

// Reached only by a link a company sent: never listed by a search engine, and the address is told to no other site.
export const metadata: Metadata = { title: 'A footprint request', robots: { index: false, follow: false }, referrer: 'no-referrer' }

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
