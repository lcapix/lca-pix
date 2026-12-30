'use client'

// Reports (stage H): "What can I hand to someone else?" First the retailer and CDP pack (Stage 6), then the catalogue of what the workspace can make now and what
// each still needs; the product report as HTML, PDF, PowerPoint, CSV or JSON; the PACT v3.0.3 footprint, which asks
// what only the company can state and is checked against the published schema and its rules before it is offered (JSON
// for the customer's system, PDF for the person); the cost per product as Excel (R4).

import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Field, Pad, Problem, Question, Section, Table, Why, usd, useWs, ws } from '@/components/lcapix/workspace/ws'
import { PREVIEWED, ReportPreview } from '@/components/lcapix/workspace/report-preview'
import { CarbonPack } from '@/components/lcapix/workspace/carbon-pack'

/** Why a report cannot be made yet; a product that is not ready says so in its own words. */
const notYet = (r: { needs: string[] }) => { const why = r.needs.join('; '); return why.startsWith('Not ready') ? `n${why.slice(1)}` : `not yet: ${why}` }

export default function ReportsPage() {
  const { data, error, setError } = useWs<any>('/reports')
  const [leftOut, setLeftOut] = useState<string | null>(null)
  const [pact, setPact] = useState<string | null>(null)
  // R11: the ratings, the ISO 14067 report and the EPD draft open below as they will read, then export.
  const [shown, setShown] = useState<string | null>(null)
  // R8: one more impact method for a product report, beside its usual figures.
  const [by, setBy] = useState('')
  if (!data) return <Pad><Problem error={error} /></Pad>
  const get = (path: string, name: string) => ws.download(path, name).catch((e) => setError(e.message))
  const reports: any[] = data.reports
  return (
    <>
      <Question q={data.question}><span style={{ fontSize: 18, fontWeight: 600 }}>{reports.filter((r) => r.ready).length} of {reports.length} ready</span></Question>
      <Pad>
        <Problem error={error} onClose={() => setError(null)} />
        {/* Stage 6: what the first user hands a customer who asked for its carbon, first. */}
        <CarbonPack />
        <Section title="Every report" flush>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '0 0 10px', fontSize: 13, color: 'var(--ds-text-2)' }}>Product reports use TRACI 2.1 with IPCC AR6. Add a section by
          <select className="ds-input" aria-label="Add a section by another impact method" value={by} onChange={(e) => setBy(e.target.value)}><option value="">no other method</option>{(data.methods ?? []).slice(1).map((m: string) => <option key={m} value={m}>{m}</option>)}</select>
          (HTML, PDF, PowerPoint and JSON; the CSV holds the inputs only)
        </label>
        <Table
          head={['Report', 'State', 'Make it']}
          rows={reports.map((r) => [
            <span key="t" title={r.about}>{r.title}</span>, r.ready ? (r.warnings?.length ? <span key="s" title={r.warnings.join('; ')}>ready, with a warning</span> : 'ready') : r.fix ? <span key="s">{notYet(r).replace(/\.$/, '')}. <Link className="ds-link" href={r.fix.href}>{r.fix.label}</Link></span> : notYet(r),
            <span key="m" style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
              {PREVIEWED.includes(r.id.split(':')[0]) ? <Button size="small" disabled={!r.ready} aria-label={`Preview ${r.title}`} onClick={() => setShown(r.id)}>Preview</Button>
                : r.id.startsWith('pact:') ? <Button size="small" disabled={!r.ready && !r.stateable} onClick={() => setPact(r.productId)}>Export</Button>
                : r.id.startsWith('product:') ? (r.ready ? r.formats.map((f: string) => <Button key={f} size="small" onClick={() => get(`/reports/product/${r.productId}?format=${f}${by ? `&method=${encodeURIComponent(by)}` : ''}`, `${r.productId}.${f}`)}>{f.toUpperCase()}</Button>)
                  : r.stateable ? <Button size="small" onClick={() => setLeftOut(r.productId)}>State what is left out</Button> : null)
                : r.ready ? r.formats.map((f: string) => <Button key={f} size="small" onClick={() => get(`/reports/${r.id}?format=${f}`, `${r.id}.${f}`)}>{f.toUpperCase()}</Button>) : null}
            </span>,
          ])}
        />
        </Section>
        {data.capacity?.length > 0 && (
          // R5a: unused capacity, shown apart and never charged to a product (the cost workbook's Capacity sheet holds the same).
          <Section title={`Capacity by place${data.capacity[0].year ? `, ${data.capacity[0].year}` : ''}`} flush>
            <Why id="reports-capacity-why"><p style={{ margin: 0 }} data-testid="reports-capacity">
              A place's rate is its pool of spend over its practical capacity. Its steps and setups are charged at it; what is left is unused capacity, shown here apart and never in a product's cost.
            </p></Why>
            <Table head={['Place', 'Pool', 'Practical capacity', 'Rate an hour', 'Used (charged)', 'Unused (not charged)']} rows={data.capacity.map((c: any) => [
              `${c.place}${c.simulated ? ' (simulated)' : ''}`,
              usd(c.pool),
              c.hours != null ? `${Number(c.hours).toLocaleString('en-US')} h` : 'not set yet',
              c.typed ? 'a typed rate is in force' : c.rate != null ? usd(c.rate) : 'waits on the capacity',
              c.usedHours != null ? `${Number(c.usedHours).toLocaleString('en-US', { maximumFractionDigits: 1 })} h${c.usedCost != null ? `, ${usd(c.usedCost)}` : ''}` : '–',
              c.unusedHours != null ? `${Number(c.unusedHours).toLocaleString('en-US', { maximumFractionDigits: 1 })} h${c.unusedCost != null ? `, ${usd(c.unusedCost)}` : ''}` : '–',
            ])} />
          </Section>
        )}
        {pact && <PactExport productId={pact} key={pact} />}
        {shown && <ReportPreview id={shown} key={shown} />}
        {leftOut && <LeftOutReport productId={leftOut} key={leftOut} get={get} by={by} />}
      </Pad>
    </>
  )
}

function PactExport({ productId }: { productId: string }) {
  const [stated, setStated] = useState({ fossilCarbonContent: '', ipcc: '', standards: '', why: '', code: '' })
  const [out, setOut] = useState<any>(null)
  const [sent, setSent] = useState<Record<string, unknown>>({})
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    const body: Record<string, unknown> = {}
    if (stated.fossilCarbonContent.trim()) body.fossilCarbonContent = stated.fossilCarbonContent.trim()
    if (stated.ipcc.trim()) body.ipccCharacterizationFactors = stated.ipcc.split(',').map((s) => s.trim()).filter(Boolean)
    if (stated.standards.trim()) body.crossSectoralStandards = stated.standards.split(',').map((s) => s.trim()).filter(Boolean)
    if (stated.why.trim()) body.exemptedWhy = stated.why.trim()
    if (stated.code.trim()) body.productCode = stated.code.trim()
    try { setOut(await ws.post(`/reports/pact/${productId}`, { stated: body })); setSent(body); setError(null) } catch (e: any) { setError(e.message) }
  }
  return (
    <div className="ds-card ds-card-pad ds-headed" data-testid="pact-export">
      <h2 className="ds-sec-title ds-headed-title">PACT v3.0.3 footprint: what only you can state</h2>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="Fossil carbon in one unit of it (kg C)" value={stated.fossilCarbonContent} onChange={(v) => setStated({ ...stated, fossilCarbonContent: v })} width={200} />
        <Field label="IPCC report(s), e.g. AR6" value={stated.ipcc} onChange={(v) => setStated({ ...stated, ipcc: v })} width={160} />
        <Field label="Standards followed, e.g. ISO14067" value={stated.standards} onChange={(v) => setStated({ ...stated, standards: v })} width={220} />
        {/* FB-3: the share left out is worked out from the product (by mass, else cost); only why is the person's. */}
        <Field label="Why inputs are left out (if any are)" value={stated.why} onChange={(v) => setStated({ ...stated, why: v })} width={260} />
        <Field label="Product code (if the records give none)" value={stated.code} onChange={(v) => setStated({ ...stated, code: v })} width={220} />
        <Button variant="primary" onClick={run}>Check and make it</Button>
      </div>
      <Problem error={error} />
      {out && out.needs.length > 0 && <Table head={['Still needed']} rows={out.needs.map((n: any) => [n.why])} />}
      {out && out.doc && (
        out.errors.length ? <Table head={['Breaks PACT (its schema or its rules)']} rows={out.errors.map((e: string) => [e])} /> : (
          <div style={{ marginTop: 12 }}>
            <p style={{ fontSize: 13 }}>Valid against the PACT v3.0.3 schema, and passes all {out.checks.length} of its rules below. PCF {out.doc.pcf.pcfExcludingBiogenicUptake} kg CO2e per {out.doc.pcf.declaredUnitAmount} {out.doc.pcf.declaredUnitOfMeasurement}; primary data share {out.doc.pcf.primaryDataShare}%.</p>
            <div style={{ display: 'flex', gap: 8, margin: '6px 0 10px' }}>
              <Button variant="primary" onClick={() => ws.download(`/reports/pact/${productId}?format=pdf&stated=${encodeURIComponent(JSON.stringify(sent))}&created=${encodeURIComponent(out.doc.created)}`, `${productId}-pact.pdf`).catch((e) => setError(e.message))}>Download PDF</Button>
              <Button onClick={() => ws.saveJson(out.doc, `${productId}-pact.json`)}>Download JSON</Button>
            </div>
            <h3 className="ds-sub-title">Primary data share, by component (PACT Methodology 4.2.2)</h3>
            <Table head={['Component', 'kg CO2e', 'Primary %', 'Why']} rows={(out.primary?.components ?? []).map((c: any) => [c.label, c.kg, c.pds, c.why])} />
            <h3 className="ds-sub-title">The rules it was checked against</h3>
            <Table head={['Check', 'Result']} rows={out.checks.map((c: any) => [c.name, `${c.pass ? 'passes' : 'fails'}: ${c.said}`])} />
            <h3 className="ds-sub-title">Assumptions written into its comment</h3>
            <ul style={{ fontSize: 12 }}>{out.assumptions.map((a: string) => <li key={a}>{a}</li>)}</ul>
          </div>
        )
      )}
    </div>
  )
}

/**
 * A product report with inputs left out (TR-1): the person states the share of the footprint they leave out and why,
 * written into the report's cut-off; nothing is pre-filled.
 */
function LeftOutReport({ productId, get, by }: { productId: string; by: string; get: (path: string, name: string) => void }) {
  const [share, setShare] = useState('')
  const [why, setWhy] = useState('')
  const ok = /^\d+(\.\d+)?$/.test(share.trim()) && Number(share) <= 100 && why.trim().length > 0
  const qs = `leftOut=${encodeURIComponent(share.trim())}&why=${encodeURIComponent(why.trim())}${by ? `&method=${encodeURIComponent(by)}` : ''}`
  return (
    <div className="ds-card ds-card-pad ds-headed" data-testid="left-out-report">
      <h2 className="ds-sec-title ds-headed-title">Some inputs are not counted: say what they leave out</h2>
      <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '0 0 8px' }}>The report lists them; your share and reason go into its cut-off. Or give them factors in the Library first.</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="Share of the footprint left out %" value={share} onChange={setShare} width={200} />
        <Field label="Why (no supplier figure yet, below our cut-off, ...)" value={why} onChange={setWhy} width={340} />
        {['html', 'pdf', 'pptx', 'csv', 'json'].map((f) => <Button key={f} size="small" disabled={!ok} onClick={() => get(`/reports/product/${productId}?format=${f}&${qs}`, `${productId}.${f}`)}>{f.toUpperCase()}</Button>)}
      </div>
    </div>
  )
}
