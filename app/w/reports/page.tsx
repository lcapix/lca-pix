'use client'

// Reports (stage H): "What can I hand to someone else?" First the retailer and CDP pack (Stage 6), then the catalogue of what the workspace can make now and what
// each still needs; the product report as HTML, PDF, PowerPoint, CSV or JSON; the PACT v3.0.3 footprint, which asks
// what only the company can state and is checked against the published schema before it is offered.

import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Field, Pad, Problem, Question, Table, ws, useWs } from '@/components/lcapix/workspace/ws'
import { CarbonPack } from '@/components/lcapix/workspace/carbon-pack'

export default function ReportsPage() {
  const { data, error, setError } = useWs<any>('/reports')
  const [leftOut, setLeftOut] = useState<string | null>(null)
  const [pact, setPact] = useState<string | null>(null)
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
        <h2 className="ds-section-label" style={{ marginTop: 20 }}>Every report</h2>
        <Table
          head={['Report', 'What it holds', 'State', 'Make it']}
          rows={reports.map((r) => [
            r.title, r.about, r.ready ? (r.warnings?.length ? `ready, with a warning: ${r.warnings.join('; ')}` : 'ready') : `not yet: ${r.needs.join('; ')}`,
            <span key="m" style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
              {r.id.startsWith('pact:') ? <Button size="small" disabled={!r.ready && !r.stateable} onClick={() => setPact(r.productId)}>Export</Button>
                : r.id.startsWith('product:') ? (r.ready ? r.formats.map((f: string) => <Button key={f} size="small" onClick={() => get(`/reports/product/${r.productId}?format=${f}`, `${r.productId}.${f}`)}>{f.toUpperCase()}</Button>)
                  : r.stateable ? <Button size="small" onClick={() => setLeftOut(r.productId)}>State what is left out</Button> : null)
                : r.ready ? r.formats.map((f: string) => <Button key={f} size="small" onClick={() => get(`/reports/${r.id}?format=${f}`, `${r.id}.${f}`)}>{f.toUpperCase()}</Button>) : null}
            </span>,
          ])}
        />
        {pact && <PactExport productId={pact} key={pact} />}
        {leftOut && <LeftOutReport productId={leftOut} key={leftOut} get={get} />}
      </Pad>
    </>
  )
}

function PactExport({ productId }: { productId: string }) {
  const [stated, setStated] = useState({ fossilCarbonContent: '', ipcc: '', standards: '', why: '', code: '' })
  const [out, setOut] = useState<any>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async () => {
    const body: Record<string, unknown> = {}
    if (stated.fossilCarbonContent.trim()) body.fossilCarbonContent = stated.fossilCarbonContent.trim()
    if (stated.ipcc.trim()) body.ipccCharacterizationFactors = stated.ipcc.split(',').map((s) => s.trim()).filter(Boolean)
    if (stated.standards.trim()) body.crossSectoralStandards = stated.standards.split(',').map((s) => s.trim()).filter(Boolean)
    if (stated.why.trim()) body.exemptedWhy = stated.why.trim()
    if (stated.code.trim()) body.productCode = stated.code.trim()
    try { setOut(await ws.post(`/reports/pact/${productId}`, { stated: body })); setError(null) } catch (e: any) { setError(e.message) }
  }
  return (
    <div className="ds-card ds-card-pad" style={{ marginTop: 16 }} data-testid="pact-export">
      <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>PACT v3.0.3 footprint: what only you can state</h2>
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
        out.errors.length ? <Table head={['Breaks the PACT schema']} rows={out.errors.map((e: string) => [e])} /> : (
          <div style={{ marginTop: 12 }}>
            <p style={{ fontSize: 13 }}>Valid against the PACT v3.0.3 schema. pCF {out.doc.pcf.pcfExcludingBiogenicUptake} kg CO2e per {out.doc.pcf.declaredUnitAmount} {out.doc.pcf.declaredUnitOfMeasurement}. Assumptions written into its comment:</p>
            <ul style={{ fontSize: 12 }}>{out.assumptions.map((a: string) => <li key={a}>{a}</li>)}</ul>
            <Button onClick={() => ws.saveJson(out.doc, `${productId}-pact.json`)}>Download JSON</Button>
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
function LeftOutReport({ productId, get }: { productId: string; get: (path: string, name: string) => void }) {
  const [share, setShare] = useState('')
  const [why, setWhy] = useState('')
  const ok = /^\d+(\.\d+)?$/.test(share.trim()) && Number(share) <= 100 && why.trim().length > 0
  const qs = `leftOut=${encodeURIComponent(share.trim())}&why=${encodeURIComponent(why.trim())}`
  return (
    <div className="ds-card ds-card-pad" style={{ marginTop: 16 }} data-testid="left-out-report">
      <h2 style={{ fontSize: 16, margin: '0 0 8px' }}>Some inputs are not counted: say what they leave out</h2>
      <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '0 0 8px' }}>The report lists them; your share and reason go into its cut-off. Or give them factors in the Library first.</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Field label="Share of the footprint left out %" value={share} onChange={setShare} width={200} />
        <Field label="Why (no supplier figure yet, below our cut-off, ...)" value={why} onChange={setWhy} width={340} />
        {['html', 'pdf', 'pptx', 'csv', 'json'].map((f) => <Button key={f} size="small" disabled={!ok} onClick={() => get(`/reports/product/${productId}?format=${f}&${qs}`, `${productId}.${f}`)}>{f.toUpperCase()}</Button>)}
      </div>
    </div>
  )
}
