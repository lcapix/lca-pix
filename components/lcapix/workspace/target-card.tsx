'use client'

// Plan's carbon target (sprint V2, T4, C3): the base year, the target, where the accepted cuts take you, and the gap.
// A year the records do not hold whole is shown as missing, never as zero.

import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Field, Num, Problem, Section, Table, Why, useWs, useWsChanged, ws } from './ws'

const t = (kg: string | null) => (kg == null ? null : Number(kg) / 1000)
const words = (kg: string) => `${Math.abs(Number(kg) / 1000).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t CO2e`

function Form({ sites, now, onSaved }: { sites: any[]; now: number | null; onSaved: (d: any) => void }) {
  const [f, setF] = useState({ site: '', baseYear: now ? String(now) : '', targetYear: '', cutPercent: '', baseTonnes: '', baseSource: '' })
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v })
  const save = () => ws.post('/plan/targets', { facilityId: f.site ? Number(f.site) : null, baseYear: f.baseYear, targetYear: f.targetYear, cutPercent: f.cutPercent, baseTonnes: f.baseTonnes || null, baseSource: f.baseSource || null })
    .then((d) => { setError(null); onSaved(d) }).catch((e) => setError(e.message))
  return (
    <>
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        {sites.length > 1 ? <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>For
          <select className="ds-input" value={f.site} onChange={(e) => set('site')(e.target.value)}><option value="">The whole company</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label> : null}
        <Field label="Base year" value={f.baseYear} onChange={set('baseYear')} width={90} />
        <Field label="Target year" value={f.targetYear} onChange={set('targetYear')} width={90} placeholder="2030" />
        <Field label="Cut, %" value={f.cutPercent} onChange={set('cutPercent')} width={80} placeholder="30" />
        <Field label="Base year t CO2e, if not in the records" value={f.baseTonnes} onChange={set('baseTonnes')} width={210} />
        <Field label="Where that is from" value={f.baseSource} onChange={set('baseSource')} width={180} />
        <Button variant="primary" onClick={save}>Save the target</Button>
      </div>
      <Problem error={error} onClose={() => setError(null)} />
    </>
  )
}

export function TargetCard() {
  const { data, setData, error, reload } = useWs<any>('/plan/targets')
  useWsChanged(reload)
  const [saved, setSaved] = useState(false)
  if (!data) return error ? <Problem error={error} /> : null
  const form = <Form sites={data.sites} now={data.year} onSaved={(d) => { setData(d); setSaved(true) }} />
  if (!data.targets.length) return (
    <Section title="Carbon target" id="plan-target">
      <p style={{ fontSize: 13, margin: '0 0 8px' }}>No target yet.</p>
      <Why id="target-set" label="Set a target"><p style={{ margin: '0 0 8px' }}>Set one to see how far the accepted cuts take you.</p>{form}</Why>
    </Section>
  )
  return (
    <Section title="Carbon target" id="plan-target" aside="scope 1 and 2 (location)">
      {data.targets.map((x: any) => {
        const y = x.target.targetYear, gap = x.gapKg == null ? null : Number(x.gapKg)
        const now = x.years.find((r: any) => r.year === x.latest)
        return (
          <div key={x.id} data-testid={`target-${x.id}`} style={{ marginBottom: 12 }}>
            <p style={{ margin: '0 0 8px', fontSize: 14 }}>
              {data.sites.length > 1 ? `${x.site}: ` : ''}{x.target.cutPercent}% below {x.target.baseYear} by {y}.{' '}
              {gap == null ? (x.baseWhy ? `No gap yet: ${x.baseWhy}.` : 'No gap yet: no full year in the records.') : gap <= 0 ? 'The accepted cuts reach it.' : Number(x.cutsKg) > 0 ? `The accepted cuts leave ${words(x.gapKg)} still to find.` : `No accepted cut counts yet: ${words(x.gapKg)} still to find.`}
            </p>
            <div className="stat-row">
              <div className="stat"><span className="stat-label">base year, {x.target.baseYear}</span><Num v={t(x.baseKg)} unit="t CO2e" dp={1} big /></div>
              <div className="stat"><span className="stat-label">target, {y}</span><Num v={t(x.endKg)} unit="t CO2e" dp={1} big /></div>
              <div className="stat"><span className="stat-label">with the accepted cuts</span><Num v={t(x.whereKg)} unit="t CO2e" dp={1} big trace={x.latest ? `${words(now?.actualKg ?? '0')} in ${x.latest}, less ${words(x.cutsKg)} a year of accepted cuts` : null} /></div>
              <div className="stat"><span className="stat-label">gap</span>{gap != null && gap <= 0 ? <span className="ds-big-word">None</span> : <Num v={t(x.gapKg)} unit="t CO2e" dp={1} big />}</div>
            </div>
            <Why id="target-why" label="Year by year">
              <Table tight head={['Year', 'On the path', 'Actual', 'Against the path']} rows={x.years.map((r: any) => [
                r.year, <Num key="p" v={t(r.pathKg)} unit="t" dp={1} />,
                r.actualKg != null ? <Num key="a" v={t(r.actualKg)} unit="t" dp={1} /> : r.why ? `missing: ${r.why}` : r.months ? `missing: ${r.months} of 12 months in the records` : r.year > new Date().getFullYear() ? 'to come' : 'missing',
                r.overKg == null ? '' : Number(r.overKg) > 0 ? `${words(r.overKg)} over` : Number(r.overKg) < 0 ? `${words(r.overKg)} under` : 'on it'])} />
              <p style={{ margin: '6px 0 0' }}>The path is a straight line from the base year to the target. {x.target.baseSource ? `The base year is from: ${x.target.baseSource}. ` : ''}
                {x.latest ? `With the accepted cuts: ${x.latest}'s carbon less the cuts still to come${x.cuts.length ? ` (${x.cuts.map((c: any) => `${c.name}, ${words(c.kg)}`).join('; ')})` : ' (none accepted yet)'}.` : ''}
                {x.already.length ? ` Not taken off again, as ${x.latest} already has them: ${x.already.map((c: any) => c.name).join(', ')}.` : ''} It takes making as much as in {x.latest ?? 'that year'}.</p>
            </Why>
          </div>
        )
      })}
      {saved ? <p role="status" style={{ fontSize: 13 }}>Saved.</p> : null}
      <Why id="target-change" label={data.sites.length > 1 ? 'Change it, or set one for a site' : 'Change the target'}>{form}</Why>
    </Section>
  )
}
