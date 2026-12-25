'use client'

/**
 * The Site ledger (doc 14, item 1): where every dollar of the year's cost of making lands (lib/workspace/ledger.ts).
 * One headline and four bars (the products, unused capacity, materials, not placed yet), the unused capacity's insight,
 * then every line behind a click: each line of the accounts and where it goes, the places and pools it passes through,
 * the products one by one (with their parts at the purchases' prices), the materials (what the products used of each
 * part bought, and what is left, with why) and what is not placed, with why.
 */
import Link from 'next/link'
import { useState } from 'react'
import { EmptyState } from '@/components/lcapix/ds/states'
import { Num, Section, Table, Why } from '@/components/lcapix/workspace/ws'
import type { costOpen } from '@/lib/workspace/books-year'
import type { Ledger } from '@/lib/workspace/ledger'

const usd = (x: string) => <Num v={x} unit="$" dp={2} />
const hrs = (x: string | null) => (x == null ? '' : `${Number(x).toLocaleString('en-US', { maximumFractionDigits: 1 })} h`)

/** T9: what the accounts leave open: how many wait to be placed and where, or that no cost is known, never a figure. */
type Open = ReturnType<typeof costOpen>
const place = (o: NonNullable<Open>) => (o.where === 'map' ? { href: '/w/site/plant', label: 'Open the Plant map' } : { href: '/w/records', label: 'Open Records' })

export function SiteLedger({ l, costOpen: o }: { l: Ledger | null | undefined; costOpen?: Open }) {
  const [open, setOpen] = useState(false)
  if (!l) return o?.headline ? (
    <Section id="site-ledger" title={o.headline}>
      <EmptyState line={<span data-testid="site-cost-open">{o.said}</span>} action={<Link className="ds-btn ds-btn--primary" href={place(o).href}>{place(o).label}</Link>} />
    </Section>
  ) : null
  const pl = l.lines.filter((x) => x.file === l.base.files.join(', '))
  const withParts = l.materials.parts.length > 0
  const others = [...new Set<string>(l.lines.filter((x) => x.file !== l.base.files.join(', ')).map((x) => x.file))]
  const lineRows = (xs: Ledger["lines"]) => xs.map((x) => [
    <span key="n" style={x.inMaking || others.includes(x.file) ? undefined : { color: 'var(--ds-text-2)' }}>{x.ref && x.ref !== x.name ? `${x.ref} ` : ''}{x.name}</span>,
    usd(x.amount), x.goesTo, x.landsIn,
  ])
  return (
    <Section id="site-ledger" title={l.headline} aside={l.base.from === 'accounts' ? `from the ${l.base.whole ? 'ledger' : 'profit and loss'}${l.base.simulated ? ' (simulated)' : ''}` : 'from the bills'}>
      <ul className="ds-builds" data-testid="site-ledger-landings">
        {l.landings.map((x) => (
          <li key={x.key} className="ds-build">
            <div className="ds-build-head">
              <span className="ds-build-name">{x.label}</span>
              <span className="ds-build-fig">{usd(x.amount)} · {x.share ?? '0.0'}%</span>
            </div>
            <div className="ds-build-track" aria-hidden="true"><div className="ds-build-bar" style={{ width: `${Math.max(0, Number(x.share ?? 0))}%` }} /></div>
          </li>
        ))}
      </ul>
      {o ? <p style={{ margin: '14px 0 0', fontSize: 13 }} data-testid="site-cost-open">{o.headline ? `${o.headline}. ` : ''}{o.said} <Link className="ds-link" href={place(o).href}>{place(o).label}</Link></p> : null}
      <div className="ds-summary-line" style={{ marginTop: 14 }}>
        <p style={{ margin: 0, fontSize: 13 }} role={l.tied ? undefined : 'alert'}>{l.said}</p>
        <button type="button" className="ds-opener" aria-expanded={open} aria-controls="site-ledger-lines" onClick={() => setOpen((x) => !x)}>See every line</button>
      </div>
      {l.insight ? (() => {
        // Doc 14 item 4: the finding's first sentence is the headline; how it is worked out sits behind "Why?".
        const [head, ...rest] = l.insight.split(/(?<=\.) (?=[A-Z])/)
        return <div data-testid="site-ledger-insight" style={{ margin: '10px 0 0', fontSize: 13 }}>{head}{rest.length ? <Why id="site-ledger-insight-why"><span>{rest.join(' ')}</span></Why> : null}</div>
      })() : null}
      <div id="site-ledger-lines" data-testid="site-ledger-lines" hidden={!open} style={{ marginTop: 14 }}>
        <p style={{ fontSize: 13, margin: '0 0 6px' }}>{l.base.said}</p>
        {pl.length ? (<>
          <h3 className="ds-sec-title" style={{ fontSize: 14, margin: '12px 0 6px' }}>Each {l.base.whole ? 'account of the ledger' : 'line of the profit and loss'}</h3>
          <Table head={['Line', '$', 'Goes to', 'Lands in']} rows={[...lineRows(pl), [<strong key="t">What making cost</strong>, usd(l.base.amount), '', '']]} />
        </>) : null}
        {others.map((f) => (
          <div key={f}>
            <h3 className="ds-sec-title" style={{ fontSize: 14, margin: '12px 0 6px' }}>Split in {f}</h3>
            <Table head={['Line', '$', 'Goes to', 'Lands in']} rows={lineRows(l.lines.filter((x) => x.file === f))} />
          </div>
        ))}
        <h3 className="ds-sec-title" style={{ fontSize: 14, margin: '12px 0 6px' }}>Through the places and pools</h3>
        <Table head={['', 'In', 'To the products', 'Unused', 'Not placed', 'How']} rows={l.pots.map((p) => [p.pot, usd(p.in), usd(p.products), usd(p.unused), usd(p.notPlaced), p.how])} />
        <h3 className="ds-sec-title" style={{ fontSize: 14, margin: '12px 0 6px' }}>In the products, one by one</h3>
        <Table head={['Product', 'Made', 'Through the places', 'Bills its steps carry', "Share of the site's rest", ...(withParts ? ["Parts at the purchases' prices"] : []), 'In all', 'A unit']} rows={[
          ...l.products.rows.map((r) => [
            `${r.product}${r.part ? ' (a made part)' : ''}`,
            r.units == null ? 'not in the records' : `${Number(r.units).toLocaleString('en-US')}${r.unit ? ` ${r.unit}` : ''}`,
            r.places.length ? <span key="p">{r.places.map((x, i) => <span key={x.place}>{i ? '; ' : ''}{x.place} {hrs(x.hours)} {usd(x.amount)}</span>)}</span> : '',
            usd(r.carried), usd(r.share), ...(withParts ? [usd(r.parts)] : []), usd(r.total), r.perUnit == null ? '' : <Num key="u" v={r.perUnit} unit="$" dp={6} />,
          ]),
          [<strong key="t">In the products</strong>, '', '', '', '', ...(withParts ? [usd(l.materials.inProducts)] : []), usd(l.products.amount), ''],
        ]} />
        {l.products.typedRates ? <p style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>The products also carry {usd(l.products.typedRates)} at hourly rates typed on the Plant map. No line of the accounts holds it, so it is not in this ledger.</p> : null}
        <h3 className="ds-sec-title" style={{ fontSize: 14, margin: '12px 0 6px' }}>Materials</h3>
        <p style={{ fontSize: 13, margin: '0 0 6px' }}>{l.materials.said}</p>
        <Table head={['Line', '$']} rows={[...l.materials.lines.map((x) => [x.name, usd(x.amount)]), ...(withParts ? [[<strong key="t">Placed in the parts</strong>, usd(l.materials.total)]] : [])]} empty="No line is placed in the parts." />
        {withParts ? (<>
          <h3 className="ds-sec-title" style={{ fontSize: 14, margin: '12px 0 6px' }}>Each part priced from the purchases</h3>
          <Table head={['Part', 'Bought', 'Price', 'Used in the products', 'Left']} rows={[
            ...l.materials.parts.map((x) => [
              x.item, <span key="b">{Number(x.quantity).toLocaleString('en-US')} {x.unit} for {usd(x.bought)}</span>, <span key="p">${x.price}/{x.unit}</span>,
              <span key="u">{usd(x.used)}{x.byProduct.length > 1 ? <span style={{ color: 'var(--ds-text-2)' }}> ({x.byProduct.map((b) => b.product).join(', ')})</span> : null}</span>, usd(x.left),
            ]),
            [<strong key="t">Into the products</strong>, '', '', usd(l.materials.inProducts), ''],
          ]} />
          <h3 className="ds-sec-title" style={{ fontSize: 14, margin: '12px 0 6px' }}>Left in materials</h3>
          <Table head={['What', '$', 'Why']} rows={[...l.materials.left.map((x) => [x.what, usd(x.amount), x.why]), [<strong key="t">Materials not in a product</strong>, usd(l.materials.amount), '']]} empty="Nothing: every dollar of the parts is in a product." />
        </>) : null}
        <h3 className="ds-sec-title" style={{ fontSize: 14, margin: '12px 0 6px' }}>Not placed yet</h3>
        <Table head={['What', '$', 'Why']} rows={l.notPlaced.lines.map((x) => [x.what, usd(x.amount), x.why])} empty="Nothing: every dollar is placed." />
      </div>
    </Section>
  )
}

