'use client'

// Home (HOME-1): "Your finances and your carbon in one place". For the year on the period bar: what the site spent and
// emitted, the products that matter most (each opens on its process), what is missing, and whether the customer pack is
// ready. An empty company is told where to start.

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Num, Pad, Problem, Question, Table, useWs, usd } from '@/components/lcapix/workspace/ws'

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)
/** A note without its "not counted:" lead, under a figure that already says "not counted". */
const bare = (note: string | null) => (note ? cap(note.replace(/^not counted(?: \([^)]*\))?:\s*/, '')) : null)

function Tile({ label, children, note }: { label: string; children: ReactNode; note?: string | null }) {
  return (
    <div className="ds-card ds-card-pad" style={{ flex: '1 1 200px', minWidth: 200 }}>
      <div style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{label}</div>
      <div style={{ marginTop: 4 }}>{children}</div>
      {note && <div style={{ fontSize: 12, color: 'var(--ds-text-2)', marginTop: 6 }}>{note}</div>}
    </div>
  )
}

const tonnes = (t: string | null, note: string | null) => (t == null ? <span style={{ color: 'var(--ds-text-2)' }}>not counted</span> : <Num v={t} unit="t CO2e" dp={3} big trace={note} />)

export default function HomePage() {
  const { data, error } = useWs<any>('/home')
  if (!data) return <Pad><Problem error={error} /></Pad>
  if (data.empty) {
    return (
      <>
        <Question q={data.question}><span style={{ fontSize: 18, fontWeight: 600 }}>Nothing in the records yet</span></Question>
        <Pad>
          <h2 className="ds-section-label">Where to start</h2>
          <ol style={{ fontSize: 14, lineHeight: 1.8 }} data-testid="home-start">
            {data.start.map((s: any) => <li key={s.step}>{s.step}: <Link className="ds-link" href={s.where}>{s.place}</Link></li>)}
          </ol>
          {data.missing.length > 0 && <Table head={['Waiting', 'Which', '']} rows={data.missing.map((m: any) => [m.what, m.why, <Link key="l" className="ds-link" href={m.where}>{m.place}</Link>])} />}
        </Pad>
      </>
    )
  }
  const { spend, emissions, products } = data
  return (
    <>
      <Question q={data.question}>
        <span style={{ fontSize: 18, fontWeight: 600 }}>{data.site}, {data.year}</span>
      </Question>
      <Pad>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }} data-testid="home-figures">
          <Tile label={`Spent in ${data.year}`} note={spend.withheld ?? [spend.energy != null ? `energy ${usd(spend.energy)} (${spend.energySaid})` : null, spend.purchases != null ? `purchases ${usd(spend.purchases)} (${spend.purchasesSaid})` : spend.purchasesSaid].filter(Boolean).join('; ')}>
            {spend.total == null ? <span style={{ color: 'var(--ds-text-2)' }}>held back</span> : <Num v={spend.total} unit="$" dp={2} big />}
          </Tile>
          <Tile label={`Emitted in ${data.year}`} note={emissions.total ? emissions.totalSaid : null}>
            {emissions.total == null ? <span style={{ color: 'var(--ds-text-2)' }}>not counted</span> : <Num v={emissions.total} unit="t CO2e" dp={3} big />}
          </Tile>
          <Tile label="Scope 1: fuels burned on site" note={bare(emissions.scope1.note)}>{tonnes(emissions.scope1.t, emissions.scope1.note)}</Tile>
          <Tile label="Scope 2: electricity (location-based)" note={bare(emissions.scope2.note)}>{tonnes(emissions.scope2.t, emissions.scope2.note)}</Tile>
          <Tile label="Scope 3" note={bare(emissions.scope3.note)}>{tonnes(emissions.scope3.t, emissions.scope3.note)}</Tile>
        </div>
        <p style={{ fontSize: 13, marginTop: 10 }}>
          The customer pack for {data.year} is {data.pack.ready ? (data.pack.verdict === 'warns' ? 'ready, with a note' : 'ready') : 'not ready yet'}: <Link className="ds-link" href="/w/reports">Reports</Link>.
        </p>

        <h2 className="ds-section-label" style={{ marginTop: 20 }}>The products that matter most</h2>
        <p style={{ fontSize: 12, color: 'var(--ds-text-2)', margin: '0 0 6px' }}>{cap(products.said)}. Each opens on its process.</p>
        {products.rows.length > 0 && (
          <div data-testid="home-products"><Table
            head={['Product', 'kg CO2e per unit', 'Cost per unit', 'Units made', `t CO2e in ${data.year}`, 'Check']}
            rows={products.rows.map((p: any) => [
              <Link key="n" className="ds-link" href={`/w/products/${p.id}`}>{p.name}</Link>,
              p.kg == null ? <span key="k" style={{ color: 'var(--ds-text-2)' }}>no number</span> : <Num key="k" v={p.kg} dp={3} />,
              p.cost == null ? <span key="c" style={{ color: 'var(--ds-text-2)' }}>no number</span> : usd(p.cost),
              p.units == null ? <span key="u" style={{ color: 'var(--ds-text-2)' }}>not known</span> : <span key="u"><Num v={p.units} /> {p.unit ? <span style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{p.unit}</span> : null}</span>,
              p.yearT == null ? '' : <Num key="y" v={p.yearT} dp={3} />,
              p.said ?? p.verdict,
            ])}
          /></div>
        )}
        {products.more > 0 && <p style={{ fontSize: 12 }}><Link className="ds-link" href="/w/products">{products.more} more on Products</Link></p>}

        <h2 className="ds-section-label" style={{ marginTop: 20 }}>What is missing</h2>
        <Table
          head={['What', 'Why it matters', 'Where']}
          rows={data.missing.map((m: any) => [cap(m.what), m.why, <Link key="l" className="ds-link" href={m.where}>{m.place}</Link>])}
          empty="Nothing: every record the year needs is in."
        />
      </Pad>
    </>
  )
}
