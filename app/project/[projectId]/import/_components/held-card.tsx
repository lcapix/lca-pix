'use client'

import type { IngestPlan } from '@/lib/ingest/maplca'

/**
 * Lines the reader could not make a flow of (a BOM count with no weight):
 * saved to the case's Held lines, where a mass per part finishes them. The
 * columns kept as data show with each line.
 */
export function HeldCard({ held }: { held: NonNullable<IngestPlan['held']> }) {
  return (
    <section className="card" style={{ padding: 20 }} aria-labelledby="held-h">
      <div id="held-h" className="eyebrow" style={{ fontSize: 10, marginBottom: 6 }}>
        HELD · {held.length} {held.length === 1 ? 'LINE WAITS' : 'LINES WAIT'} FOR A MASS
      </div>
      <p style={{ margin: '0 0 8px', fontSize: 12, color: 'var(--text-tertiary)' }}>
        Saved with the case under Held lines: give each a mass per part there to count it.
      </p>
      {held.map((h, i) => (
        <div key={i} style={{ padding: '4px 0', borderTop: '1px solid var(--border-subtle)', fontSize: 12.5 }}>
          <span>{h.label && h.label !== h.substance_text ? `${h.label} · ` : ''}{h.substance_text}</span>
          <span className="mono" style={{ marginLeft: 8, color: 'var(--text-secondary)' }}>
            {h.quantity !== null ? `${h.quantity} ${h.unit}` : 'no quantity'}
          </span>
          {h.kept && (
            <span style={{ display: 'block', fontSize: 11, color: 'var(--text-tertiary)' }}>
              {Object.entries(h.kept).map(([k, v]) => `${k}: ${v}`).join(' · ')}
            </span>
          )}
        </div>
      ))}
    </section>
  )
}
