'use client'

// Site: Waste and chemicals (sprint V2, T4, C2): "Do our waste and chemicals reach a limit we have to report?" Each site by
// itself, because EPA's generator size and its chemical report are each site's own. A check, never legal advice.

import { Num, Pad, Problem, Question, Section, Table, Why } from '@/components/lcapix/workspace/ws'
import { useSitePick } from '@/components/lcapix/workspace/site-pick'
import { usePeriod } from '@/components/lcapix/workspace/period'
import { ActionForm } from '@/components/lcapix/books/action-form'
import { useBooksApi } from '@/components/lcapix/books/use-books-api'
import { booksDate, booksNumber } from '@/lib/books/format'
import type { Rule, WasteChecks } from '@/lib/site/waste'
import { TakeBack } from './activity-sections'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthOf = (ym: string) => MONTHS[Number(ym.slice(5)) - 1]
const SIZE: Record<string, string> = { very_small: 'Very small quantity generator', small: 'Small quantity generator', large: 'Large quantity generator' }
const RANK = ['very_small', 'small', 'large']
const USE: Record<string, string> = { manufactured: 'made', processed: 'processed', otherwise_used: 'otherwise used' }
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const RuleLink = ({ r }: { r: Rule }) => <a className="ds-link" href={r.url} target="_blank" rel="noreferrer">{r.said} ({r.citation})</a>

function OneSite({ id, year, many }: { id: number | null; year: number; many: boolean }) {
  const { data, error, refused, reload } = useBooksApi<{ checks: WasteChecks | null }>(`/api/books/waste-checks?year=${year}${id ? `&facility_id=${id}` : ''}`)
  const c = data?.checks
  if (error || refused) return <Problem error={error ?? refused} />
  if (!data) return <p aria-busy="true" />
  if (!c) return <p>There is no site to check yet.</p>
  const sized = c.months.filter((m) => m.size), top = [...sized].sort((a, b) => RANK.indexOf(b.size!) - RANK.indexOf(a.size!))[0], unknown = c.months.filter((m) => !m.size)
  const file = c.chemicals.filter((x) => x.report), near = c.chemicals.filter((x) => !x.report && Number(x.nearestPercent ?? 0) >= 80)
  const at = many ? `${c.site.name}: ` : ''
  return (
    <div data-testid={`waste-site-${c.site.id}`} style={{ display: 'grid', gap: 20 }}>
      <Section title={`${at}Hazardous waste by month, ${year}`}>
        {c.months.length ? <>
          <p style={{ fontSize: 13, margin: 0 }} data-testid="waste-head">
            {top ? `The highest month, ${monthOf(top.month)}, points to a ${SIZE[top.size!].toLowerCase()}.` : 'No month can be sized yet.'}
            {unknown.length ? ` ${unknown.map((m) => monthOf(m.month)).join(', ')}: size not known.` : ''}
            {c.months.some((m) => m.full.length) ? ` Check ${c.months.flatMap((m) => m.full).join(', ')} on paper: only four waste lines of a manifest are kept here, so ${c.months.filter((m) => m.full.length).map((m) => monthOf(m.month)).join(', ')} may be more.` : ''}
            {c.missingMonths.length ? ` No manifests in the records for ${plural(c.missingMonths.length, 'month')}.` : ''}
            {c.simulated ? ' These manifests are simulated, not a record.' : ''}
          </p>
          <Table head={['Month', 'Hazardous waste', 'Acute hazardous waste', 'Points to']} rows={[
            ...c.months.map((m) => [monthOf(m.month), <Num key="h" v={m.hazardousKg} unit="kg" dp={1} trace={m.why} />, <Num key="a" v={m.acuteKg} unit="kg" dp={1} />, m.size ? SIZE[m.size] : 'not known']),
            ...c.missingMonths.map((m) => [monthOf(m), 'no manifests', '', 'not known']),
          ].sort((a, b) => MONTHS.indexOf(String(a[0])) - MONTHS.indexOf(String(b[0])))} />
          <Why id="waste-why">
            {c.months.map((m) => (
              <div key={m.month} style={{ margin: '0 0 8px' }}>
                <p style={{ margin: 0 }}>{monthOf(m.month)}: {m.why}{/[.]$/.test(m.why) ? '' : '.'}</p>
                {m.rules.map((r) => <p key={r.said} style={{ margin: 0 }}>Rule: <RuleLink r={r} /></p>)}
                {m.lines.map((l, i) => <p key={i} style={{ margin: 0, color: 'var(--ds-text-2)' }}>Manifest {l.manifest}, {booksDate(l.shippedOn)}: {l.what}, {l.quantity}{l.codes.length ? `, ${l.codes.join(' ')}` : ''}{l.kg === null ? ', not counted in kg' : ` = ${booksNumber(l.kg, 2)} kg`}</p>)}
              </div>
            ))}
            <p style={{ margin: '6px 0 0' }}>EPA sizes a site by the waste it makes in a month. Manifests say when it was shipped, so waste kept on site can move a month up or down. A month with no manifest is not a month with no waste. These are the federal limits; your state may be stricter. Cleanup waste from an acute spill has its own limit of 100 kg, which manifests do not mark.</p>
          </Why>
        </> : <p style={{ fontSize: 13, margin: 0 }} data-testid="waste-head">No hazardous waste manifests for {year} in the records. Drop them on <a className="ds-link" href="/w/records">Records</a> to see each month&apos;s size.</p>}
        <Why id="waste-limits" label="The limits">{c.limits.map((r) => <p key={r.said} style={{ margin: '0 0 4px' }}><RuleLink r={r} /></p>)}</Why>
      </Section>
      <Section title={`${at}Chemicals used, ${year}`}>
        <p style={{ fontSize: 13, margin: 0 }} data-testid="chemicals-head">
          {!c.chemicals.length ? `No chemicals for ${year} in the records. Add what you made, processed or used below, from purchase records and safety data sheets.`
            : file.length ? `${file.map((x) => x.name).join(', ')}: over the limit for EPA's yearly chemical report, if the site has ten or more full-time staff.`
            : near.length ? `Close to the limit: ${near.map((x) => `${x.name}, ${x.nearestPercent}%`).join('; ')}.` : 'None is over its limit.'}
        </p>
        {c.chemicals.length ? <Table head={['Chemical', 'Amount', 'Limit', 'How near', 'Report']} rows={c.chemicals.flatMap((x) => (x.uses.length ? x.uses : [null]).map((u, i) => [
          i ? '' : `${x.name} (${x.cas})`, u ? `${booksNumber(u.amount, 2)} ${u.unit} ${USE[u.use]}` : x.rows.map((r) => `${booksNumber(r.quantity, 2)} ${r.unit} ${USE[r.use]}`).join('; '),
          u ? `${booksNumber(u.limit, 1)} ${u.unit}` : 'none found', u ? <Num key="p" v={u.percent} unit="%" dp={1} /> : '', i ? '' : x.report ? 'over the limit' : x.listed ? 'not needed' : 'not on EPA\'s list',
        ]))} /> : null}
        {c.chemicals.length ? <Why id="chemicals-why">
          {c.chemicals.map((x) => <div key={x.cas} style={{ margin: '0 0 8px' }}>
            <p style={{ margin: 0 }}>{x.name}: {x.report ? 'over a limit' : x.why ?? 'under every limit'}.</p>
            {x.uses.map((u) => <p key={u.use} style={{ margin: 0 }}>Rule: <RuleLink r={u.rule} /></p>)}
            {x.rows.map((r) => <p key={r.id} style={{ margin: 0, color: 'var(--ds-text-2)' }}>{booksDate(r.day)}: {booksNumber(r.quantity, 2)} {r.unit} {USE[r.use]}{r.what ? `, ${r.what}` : ''}. From: {r.source}{r.simulated ? ' (made-up data)' : ''}. <TakeBack url={`/api/books/activity-records/${r.id}`} what={`${x.name} of ${booksDate(r.day)}`} onDone={reload} /></p>)}
          </div>)}
          <p style={{ margin: '6px 0 0' }}>
            {c.site.industry === 'no' ? 'The site\'s industry is not one EPA asks to report. ' : c.site.industry === 'some' ? 'Only part of the site\'s industry has to report: check EPA\'s list. ' : c.site.industry === 'not known' ? 'The site has no industry code yet: set it on Carbon. ' : ''}
            The report is for a site with <RuleLink r={c.staff} />. A chemical not on the list can still count as a compound of a metal that is: check its safety data sheet.
          </p>
        </Why> : null}
        <Why id="chemical-add" label="Add a chemical">
          <ActionForm url="/api/books/activity-records" submitLabel="Save the chemical" shape={(b) => ({ facility_id: c.site.id, kind: 'chemical', ...b })} onDone={() => { void reload(); return 'Saved.' }} fields={[
            { name: 'cas_number', label: 'CAS number', required: true, width: 120, placeholder: '108-88-3', hint: 'On the safety data sheet, section 3' },
            { name: 'description', label: 'Name', width: 180 },
            { name: 'chemical_use', label: 'What happened to it', kind: 'select', required: true, options: [{ value: 'otherwise_used', label: 'Used up, not in the product (a solvent, a cleaner)' }, { value: 'processed', label: 'Went into a product' }, { value: 'manufactured', label: 'Made here' }] },
            { name: 'quantity', label: 'Amount', kind: 'money', required: true, width: 110 },
            { name: 'quantity_unit', label: 'Unit', kind: 'select', required: true, options: ['lb', 'kg', 'g', 'short ton', 'tonne'].map((x) => ({ value: x, label: x })) },
            { name: 'in_alloy', label: 'Lead in stainless steel, brass or bronze', kind: 'checkbox' },
            { name: 'happened_on', label: 'Date', kind: 'date', required: true, initial: `${year}-12-31` },
            { name: 'source', label: 'Where it is from', required: true, width: 220 },
          ]} />
        </Why>
      </Section>
    </div>
  )
}

export function WasteChemicalsPage() {
  const p = usePeriod(), { sites, site } = useSitePick()
  const year = p?.period?.year ?? new Date().getFullYear()
  if (p && !p.loaded) return <Pad><p aria-busy="true" /></Pad>
  const shown = site ? [site.id] : sites.length > 1 ? sites.map((s) => s.id) : [null]
  return (
    <>
      <Question q="Do our waste and chemicals reach a limit we have to report?"><span data-testid="not-legal-advice">A check to help you file. It is not legal advice.</span></Question>
      <Pad>{shown.map((id) => <OneSite key={id ?? 'one'} id={id} year={year} many={shown.length > 1} />)}</Pad>
    </>
  )
}
