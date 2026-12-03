// The 404 in V1's look (47-not-found): the mark and name on top, then a mono eyebrow, the big line, and the ways back as
// V1's pill links. The words are the ones the app showed before (Next's own "This page could not be found."); the two
// ways back are names the app already uses: Home (the workspace) and Log in.

import Link from 'next/link'
import { PixelMark } from '@/components/lcapix/shell/shell-icons'

export default function NotFound() {
  return (
    <div className="ds-nf">
      <header className="ds-nf-bar">
        <Link href="/w" className="ds-nf-brand"><PixelMark size={28} /> <span>LCAPIX</span></Link>
      </header>
      <main className="ds-nf-main">
        <div className="ds-nf-words">
          <p className="ds-nf-eyebrow">404</p>
          <h1 className="ds-nf-title">This page could not be found.</h1>
          <nav aria-label="Ways back" className="ds-nf-ways">
            <Link href="/w" className="ds-nf-pill ds-nf-pill--dark">Home</Link>
            <Link href="/auth/login" className="ds-nf-pill">Log in</Link>
          </nav>
        </div>
        {/* V1's figure: a tier with one branch drawn dashed, the one that is not here. Decorative. */}
        <svg className="ds-nf-fig" width="240" height="170" viewBox="0 0 240 170" aria-hidden focusable="false">
          <rect x="62" y="6" width="68" height="32" rx="6" fill="#fff" stroke="#8ccaa6" strokeWidth="1.6" />
          <path d="M96 38v16M34 54h170M34 54v14M204 54v14M34 102v22" stroke="#9aa39e" strokeWidth="1.2" fill="none" />
          <rect x="0" y="68" width="68" height="34" rx="6" fill="#fff" stroke="#f0a68a" strokeWidth="1.6" />
          <rect x="170" y="68" width="70" height="34" rx="6" fill="none" stroke="#9aa39e" strokeWidth="1.4" strokeDasharray="5 4" />
          <rect x="8" y="124" width="52" height="30" rx="6" fill="#fff" stroke="#f5c971" strokeWidth="1.6" />
        </svg>
      </main>
    </div>
  )
}
