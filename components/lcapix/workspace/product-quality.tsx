'use client'

// V2 sprint, R11a: how well the data behind a product fit it, in "How sure". One plain line; each input's three scores
// and their reasons behind "Why?"; a score changed in a card beside them, with a reason, on its own button.
import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Beside, ChooseBox, dayWords, SideCard, TextBox, useHold } from './side-form'
import { Table, Why } from './ws'

type Indicator = 'technology' | 'place' | 'time'
const NAMES: Array<[Indicator, string, string]> = [
  ['technology', 'Technology', 'Is the figure for this very thing, or for something like it?'],
  ['place', 'Place', 'Is it for where the thing is made?'],
  ['time', 'Time', 'Is it for the same years as the footprint?'],
]
const small = { display: 'block', fontSize: 12, color: 'var(--ds-text-2)' } as const

export function ProductQuality({ q, act, busy }: { q: any; act: (path: string, body: Record<string, unknown>) => Promise<any>; busy: boolean }) {
  const [form, setForm] = useState<{ key: string; indicator: Indicator; score: string; reason: string } | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  useHold(!!form?.reason)
  if (!q) return null
  const row = q.rows.find((r: any) => r.key === form?.key)
  const now = row && form ? row.ratings[form.indicator] : null
  const send = async (body: Record<string, unknown>) => {
    const out = await act('/ratings', { input: form!.key, indicator: form!.indicator, ...body })
    if (out) { setSaid(out.said); setForm(null) }
  }
  const score = (r: any, k: Indicator) => {
    const x = r.ratings[k]
    return <span key={k} style={{ display: 'block', minWidth: 150 }}>
      <strong>{x.score ?? 'Not rated'}</strong>
      <span style={small}>{x.why}{x.earlier ? ` ${x.earlier}` : ''}</span>
      {x.said ? <span style={small}>Given by {x.said.by ?? 'a person'}, {dayWords(x.said.at)}. The rule says {x.rule.score ?? 'not rated'}.</span> : null}
    </span>
  }
  return (
    <>
      <p className="ds-howsure" data-testid="quality-said" style={{ margin: '6px 0 0' }}>{q.said}</p>
      {q.rows.length > 0 && <Why id="quality-why" label="Why these scores?">
        <Beside side={form && row ? (
          <SideCard key={form.key} title={`Change a score: ${row.label}`} onClose={() => setForm(null)}>
            <ChooseBox label="Which score" value={form.indicator} onChange={(v) => setForm({ ...form, indicator: v as Indicator, score: '' })} options={NAMES.map(([k, n]) => [k, n] as const)} hint={NAMES.find(([k]) => k === form.indicator)![2]} />
            <p style={{ margin: 0, fontSize: 13 }}>Now <strong>{now.score ?? 'not rated'}</strong>. {now.why}</p>
            <ChooseBox label="Your score" value={form.score} onChange={(v) => setForm({ ...form, score: v })} none="Choose" options={[1, 2, 3, 4, 5].filter((n) => n >= row.best[form.indicator]).map((n) => [String(n), n === 1 ? '1, the best' : n === 5 ? '5, the worst' : String(n)] as const)} hint={row.best[form.indicator] > 1 ? "1 and 2 are only for a maker's own data. This factor is an average." : undefined} />
            <TextBox label="Why" value={form.reason} onChange={(v) => setForm({ ...form, reason: v })} hint="It stays with the score, and goes into the PACT file." />
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button variant="primary" busy={busy} disabled={!form.score || !form.reason.trim()} onClick={() => send({ score: form.score, reason: form.reason })}>Save score</Button>
              {now.said ? <Button busy={busy} onClick={() => send({ clear: true })}>Use the rule again</Button> : null}
            </div>
          </SideCard>
        ) : null}>
          {said && !form ? <div role="status" className="ds-callout ds-callout--success" data-testid="quality-saved">{said}</div> : null}
          <div data-testid="quality-table" style={{ maxHeight: 420, overflow: 'auto', minWidth: 0 }}>
            <Table tight head={['Input', '% of carbon', 'Technology', 'Place', 'Time', '']} rows={q.rows.map((r: any) => [
              <span key="i" style={{ display: 'block', minWidth: 140 }}>{r.label}<span style={small}>{r.from}</span></span>, r.share,
              ...NAMES.map(([k]) => score(r, k)),
              <button key="c" type="button" className="ds-link" aria-label={`Change a score of ${r.label}`} onClick={() => { setSaid(null); setForm({ key: r.key, indicator: 'technology', score: '', reason: '' }) }}>Change</button>,
            ])} />
          </div>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--ds-text-2)' }}>
            Scores follow fixed rules from {q.source}, and are read from what each source says. The footprint is taken to run to {dayWords(q.to)}. The product&apos;s scores are each input&apos;s, weighted by its carbon.
            {q.without.length ? ` No carbon is counted for ${q.without.length} input${q.without.length === 1 ? '' : 's'}, so there is nothing to rate: ${q.without.slice(0, 3).map((x: any) => x.label).join(', ')}${q.without.length > 3 ? ` and ${q.without.length - 3} more` : ''}.` : ''}
          </p>
        </Beside>
      </Why>}
    </>
  )
}
