'use client'

// Home (HOME-1): "Your finances and your carbon in one place". For the year on the period bar: what the site spent and
// emitted, the products that matter most (each opens on its process), what is missing, and whether the customer pack is
// ready. An empty company is told where to start.

import type { ReactNode } from 'react'
import Link from 'next/link'
import { Bill } from '@/components/lcapix/workspace/bill-check'
import { Num, Pad, Problem, Question, Section, Table, Why, useWs, usd } from '@/components/lcapix/workspace/ws'

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)
/** A note without its "not counted:" lead, under a figure that already says "not counted". */
const bare = (note: string | null) => (note ? cap(note.replace(/^not counted(?: \([^)]*\))?:\s*/, '')) : null)

/** One figure of V1's stat card: its label, the number, and what it rests on. */
function Tile({ label, children, note }: { label: string; children: ReactNode; note?: string | null }) {
  return (
    <div className="ds-tile">
      <div className="ds-tile-label">{label}</div>
      <div className="ds-tile-fig">{children}</div>
      {note && <div className="ds-tile-note">{note}</div>}
    </div>
  )
}

const tonnes = (t: string | null, note: string | null) => (t == null ? <span style={{ color: 'var(--ds-text-2)' }}>not counted</span> : <Num v={t} unit="t CO2e" dp={3} big trace={note} />)

export default function HomePage() {
  const { data, error, reload } = useWs<any>('/home')
  if (!data) return <Pad><Problem error={error} /></Pad>
  if (data.empty) {
    return (
      <>
        <Question q={data.question}><span style={{ fontSize: 18, fontWeight: 600 }}>{data.start.some((s: any) => s.done) ? `Started: ${data.start.filter((s: any) => s.done).length} of ${data.start.length} steps done` : 'Nothing in the records yet'}</span></Question>
        <Pad>
          <Section title="Where to start">
            <ol style={{ fontSize: 14, lineHeight: 1.8, margin: 0 }} data-testid="home-start">
              {data.start.map((s: any) => s.done
                ? <li key={s.step} style={{ color: 'var(--ds-text-2)' }}>{s.step}: done, {s.done} (<Link className="ds-link" href={s.where}>{s.place}</Link>)</li>
                : <li key={s.step}>{s.step}: <Link className="ds-link" href={s.where}>{s.place}</Link></li>)}
            </ol>
          </Section>
          {data.missing.length > 0 && <div className="ds-card ds-sec"><div className="ds-sec-body ds-sec-body--flush"><Table head={['Waiting', 'Which', '']} rows={data.missing.map((m: any) => [m.what, m.why, <Link key="l" className="ds-link" href={m.where}>{m.place}</Link>])} /></div></div>}
        </Pad>
      </>
    )
  }
  const { spend, emissions, products } = data
  // A bill nothing can be set against is not a check yet: it waits under "What is missing", with its figure and why.
  const bills: any[] = data.bills ?? []
  const checked = bills.some((b) => b.expected != null)
  const missing: any[] = [...data.missing, ...(bills.length && !checked ? [{ what: 'Bill check', where: '/w/records', place: 'Records',
    why: bills.map((b) => `${b.what}, ${b.span}, ${usd(b.actual)}. ${b.why}`).join(' ') }] : [])]
  return (
    <>
      <Question q={data.question}>
        <div className="ds-answer-eyebrow">{data.site}, {data.year}</div>
        <div className="ds-tiles ds-tiles--in" data-testid="home-figures">
          <Tile label={spend.books ? `Spent on making in ${data.year}` : `Spent in ${data.year}`} note={spend.withheld ?? (spend.books ? `from the accounts${spend.books.simulated ? ' (simulated)' : ''}${spend.books.waiting ? `; ${spend.books.waiting === 1 ? '1 account is' : `${spend.books.waiting} accounts are`} not placed yet and not counted` : ''}` : null) ?? [spend.energy != null ? `energy ${usd(spend.energy)} (${spend.energySaid})` : null, spend.purchases != null ? `purchases ${usd(spend.purchases)} (${spend.purchasesSaid})` : spend.purchasesSaid].filter(Boolean).join('; ')}>
            {spend.total == null ? <span style={{ color: 'var(--ds-text-2)' }}>held back</span> : <Num v={spend.total} unit="$" dp={2} big trace={spend.books ? `${spend.books.files.join(', ')}${spend.books.simulated ? ' (simulated)' : ''}, as placed on the Plant map` : null} />}
          </Tile>
          <Tile label={`Emitted in ${data.year}`} note={null}>
            {emissions.total == null ? <span style={{ color: 'var(--ds-text-2)' }}>not counted</span> : <Num v={emissions.total} unit="t CO2e" dp={3} big trace={emissions.totalSaid} />}
          </Tile>
          <Tile label="Scope 1: fuels" note={bare(emissions.scope1.note)}>{tonnes(emissions.scope1.t, emissions.scope1.note)}</Tile>
          <Tile label="Scope 2: electricity" note={bare(emissions.scope2.note) ?? (emissions.scope2.t != null ? 'location-based' : null)}>{tonnes(emissions.scope2.t, emissions.scope2.note)}</Tile>
          <Tile label="Scope 3" note={emissions.scope3.t == null && /15 categories/.test(emissions.scope3.note ?? '') ? 'see Reports' : bare(emissions.scope3.note)}>{tonnes(emissions.scope3.t, emissions.scope3.note)}</Tile>
        </div>
      </Question>
      <Pad>
        <p className="ds-summary" style={{ margin: 0 }}>
          The customer pack for {data.year} is {data.pack.ready ? (data.pack.verdict === 'warns' ? 'ready, with a note' : 'ready') : 'not ready yet'}: <Link className="ds-link" href="/w/reports">Reports</Link>.
        </p>

        {spend.books && (
          <Section title={`What making cost in ${data.year}`} flush>
            <div data-testid="home-making"><Table head={['Where it went', 'Amount', 'Share']} rows={[
              ...spend.books.groups.map((g: any) => [cap(g.what), <Num key="a" v={g.amount} unit="$" dp={2} />, `${(100 * Number(g.amount) / Number(spend.books.making)).toFixed(1)}%`]),
              [<b key="t">All of making</b>, <Num key="a" v={spend.books.making} unit="$" dp={2} />, '100%'],
            ]} /></div>
            <Why id="home-making-why">
              <p style={{ margin: 0 }}>{cap([spend.books.energyCheck, spend.books.outside ? `${spend.books.outside.names.join(' and ')} (${usd(spend.books.outside.amount)}) placed outside: not a cost of making` : null, spend.books.sales ? `sales ${usd(spend.books.sales)}` : null].filter(Boolean).join('; '))}.</p>
              {spend.books.partsCheck && <p style={{ margin: '6px 0 0' }} data-testid="home-parts-check">Parts check: {spend.books.partsCheck.said}.</p>}
            </Why>
          </Section>
        )}
        {checked && <Section title="This month&apos;s bill" id="home-bill">{bills.map((b: any) => <Bill key={`${b.bill}${b.answer?.on ?? ''}${b.answer?.answer ?? ''}`} b={b} onSaved={reload} />)}</Section>}

        <Section title="The products that matter most" flush>
        {products.rows.length > 0 && (
          <div data-testid="home-products"><Table
            head={['Product', 'kg CO2e per unit', 'Cost per unit', 'Units made', `t CO2e in ${data.year}`, 'Check']}
            rows={products.rows.map((p: any) => [
              <Link key="n" className="ds-link" href={`/w/products/${p.id}`}>{p.name}</Link>,
              p.kg == null ? <span key="k" style={{ color: 'var(--ds-text-2)' }}>no number</span> : <Num key="k" v={p.kg} dp={3} />,
              p.cost == null ? <span key="c" style={{ color: 'var(--ds-text-2)' }}>no number</span> : usd(p.cost),
              p.units == null ? <span key="u" style={{ color: 'var(--ds-text-2)' }}>not known</span> : <span key="u"><Num v={p.units} /> {p.unit ? <span style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{p.unit}</span> : null}</span>,
              p.yearT == null ? '' : <Num key="y" v={p.yearT} dp={3} />,
              <span key="v" title={p.said ?? undefined}>{p.verdict === 'passes' ? 'checked' : p.verdict === 'fails' ? 'not shown' : `${(p.said?.match(/(\d+) things? to check/)?.[1]) ?? 'some'} to check`}</span>,
            ])}
          /></div>
        )}
        {products.rows.length > 0 && <Why id="home-products-why"><p style={{ margin: 0 }}>{cap(products.said)}. Each opens on its process.</p>{products.rows.filter((p: any) => p.said).map((p: any) => <p key={p.id} style={{ margin: '4px 0 0' }}>{p.name}: {p.said}</p>)}</Why>}
        {products.more > 0 && <p className="ds-sec-foot"><Link className="ds-link" href="/w/products">{products.more} more on Products</Link></p>}
        </Section>

        <Section title="What is missing" flush>
        <Table
          head={['What', 'Where']}
          rows={missing.map((m: any) => [<span key="w" title={m.why}>{cap(m.what)}</span>, <Link key="l" className="ds-link" href={m.where}>{m.place}</Link>])}
          empty="Nothing: every record the year needs is in."
        />
        {missing.length > 0 && <Why id="home-missing-why">{missing.map((m: any, i: number) => <p key={i} style={{ margin: i ? '4px 0 0' : 0 }}>{cap(m.what)}: {m.why}</p>)}</Why>}
        </Section>
      </Pad>
    </>
  )
}
