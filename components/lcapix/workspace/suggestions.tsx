'use client'

// Plan's suggestions (V2 sprint T7): "What should we change next?" The engine works every $ and kg from the plant's own
// bills; the expert, where one is set up, only picks and says why; a person accepts or rejects each and saves. A draft is
// dashed. A recorded reply (tests) says so on the card and above it, so it is never taken for the expert's answer.

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/lcapix/ds'
import { ASK_AN_ENGINEER } from '@/lib/agent/expert/words'
import { Field, Num, Problem, Section, Table, Why, usd, useWs, useWsChanged, ws } from './ws'

const quiet = { fontSize: 13, color: 'var(--ds-text-2)', margin: 0 } as const
const whole = (v: string) => `$${Math.round(Number(v)).toLocaleString('en-US')}`
const amount = (v: string | null, unit: string) => (v == null ? 'not known' : `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 0 })} ${unit}`)
const n = (v: number) => v.toLocaleString('en-US')
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' })
const PLACE: Record<string, [string, string]> = { records: ['/w/records', 'Records'], site: ['/w/site/carbon', 'Carbon'], library: ['/w/library', 'Library'], products: ['/w/products', 'Products'] }
/** How many drafts show before a press for the rest, so the list of cuts stays near. */
const FIRST = 3
interface Choice { accept: boolean; reason: string }

/** Both sides of using a chemical again: what is not thrown away, and what is not bought. */
function BothSides({ r }: { r: any }) {
  const side = (name: string, x: any) => [name, amount(x.weight ?? null, 'kg'), x.saves == null ? 'not known' : usd(x.saves), x.kg == null ? 'not known' : amount(x.kg, 'kg CO2e'), x.why ?? '']
  return <Table tight head={['Each year', 'Weight', 'Saves', 'Carbon', 'Not known because']} rows={[side('Not thrown away', r.thrownAway), side('Not bought again', r.bought)]} />
}

function Card({ s, year, past, choice, onChoose, mayDecide, recorded }: { s: any; year: number | null; past: any; choice: Choice | undefined; onChoose: (c: Choice | null) => void; mayDecide: boolean; recorded: boolean }) {
  const e = s.engine, draft = s.status === 'draft', r = e?.reuse
  const spread = e?.savesFrom != null && e.savesTo != null && e.savesFrom !== e.savesTo ? `${whole(e.savesFrom)} to ${whole(e.savesTo)}` : null
  return (
    <article className="sg-card" data-status={s.status} data-testid={`suggestion-${s.code}`} aria-label={s.name}>
      <div className="sg-top"><h3 className="sg-name">{s.name}</h3><span className="sg-tag">{draft ? 'Draft' : s.status === 'accepted' ? 'Accepted' : 'Rejected'}</span></div>
      {recorded && <p className="sg-note">Recorded reply, for testing.</p>}
      {r?.simulated && <p className="sg-note">Worked from simulated records.</p>}
      {e && <p style={quiet}>Where: {r ? `the spent ${r.chemical} on your waste records` : `${e.about}, across the site`}</p>}
      <div className="sg-figures">
        <span>{s.saves == null ? <>$ not known</> : <><Num v={s.saves} unit="$" dp={0} trace={e?.lines.map((l: any) => l.how).join('; ')} /> a year</>}</span>
        <span>{s.kg == null ? 'Carbon not known' : <><Num v={Number(s.kg) / 1000} unit="t CO2e" dp={3} trace={e?.lines.filter((l: any) => l.kg != null).map((l: any) => l.how).join('; ')} /> a year</>}</span>
      </div>
      {spread && <p style={quiet}>{r ? `At most ${whole(e.savesTo)}, if as much comes back as EPA's published range allows` : `Half of past plants: ${spread}`}</p>}
      {s.question && <p style={quiet}>{s.question}</p>}
      {s.why && <p style={{ margin: 0 }}>{s.why}</p>}
      {r && <><BothSides r={r} /><p style={{ margin: 0, fontWeight: 600 }}>{ASK_AN_ENGINEER}</p></>}
      {!s.live && <div className="ds-callout" role="status"><span>Your records changed since this was worked out. Work the list out again.</span></div>}
      <Why id={`suggestion-why-${s.code}`} label="What it rests on">
        {e?.lines.map((l: any, i: number) => <p key={i} style={{ margin: '0 0 6px' }}>{l.quantity != null ? `${Number(l.quantity).toLocaleString('en-US', { maximumFractionDigits: 0 })} ${l.unit}, ` : ''}{usd(l.saves)}{l.kg != null ? `, ${amount(l.kg, 'kg CO2e')}` : ''} a year: {l.how}.</p>)}
        {r?.basis.map((b: string) => <p key={b} style={{ margin: '0 0 6px' }}>{b}.</p>)}
        {e?.told && <p style={{ margin: '0 0 6px' }}>Told to {n(e.told.plants)} of {n(e.told.of)} past plants{e.told.trade ? ' in your trade' : ''}. {e.payback ? `Half of them were paid back in ${Number(e.payback[0]).toFixed(1)} to ${Number(e.payback[2]).toFixed(1)} years. ` : ''}Source: <a href={past.url} target="_blank" rel="noreferrer">{past.said}</a>.</p>}
        {s.cites.length > 0 && <p style={{ margin: '0 0 6px' }}>Your {year ?? ''} records: {s.cites.slice(0, 6).map((c: any) => `${c.file}, ${c.row}`).join('; ')}{s.cites.length > 6 ? `; and ${s.cites.length - 6} more rows` : ''}.</p>}
        {e && <p style={{ margin: '0 0 6px' }}>How sure: {e.howSure.replace(ASK_AN_ENGINEER, '').trim()}</p>}
        {e && <p style={{ margin: 0 }}>What would firm it up: {[...(e.firmWords ?? []).map((w: string) => `${w}.`), e.firmUp].join(' ')}</p>}
      </Why>
      {!draft && <p style={quiet}>{s.status === 'accepted' ? 'Accepted' : 'Rejected'}{s.decidedBy ? ` by ${s.decidedBy}` : ''}{s.decidedAt ? `, ${day(s.decidedAt)}` : ''}{s.reason ? `: "${s.reason}"` : ''}{s.status === 'accepted' ? '. It is in the list of cuts.' : ''}</p>}
      {draft && mayDecide && (
        <div className="sg-decide">
          <Button size="small" variant={choice?.accept === true ? 'primary' : 'secondary'} aria-pressed={choice?.accept === true} aria-label={`Accept: ${s.name}`} disabled={s.saves == null || !s.live}
            disabledReason={s.saves == null ? 'Its $ a year is not known yet' : undefined} onClick={() => onChoose(choice?.accept === true ? null : { accept: true, reason: '' })}>Accept</Button>
          <Button size="small" variant={choice?.accept === false ? 'danger' : 'secondary'} aria-pressed={choice?.accept === false} aria-label={`Reject: ${s.name}`} onClick={() => onChoose(choice?.accept === false ? null : { accept: false, reason: '' })}>Reject</Button>
          {choice?.accept === false && <Field label="Why you reject it" value={choice.reason} onChange={(v) => onChoose({ accept: false, reason: v })} width={220} />}
        </div>
      )}
    </article>
  )
}

/** What goes and what stays, before anything is sent. The exact text is one press further, word for word. */
function AskTheExpert({ data, busy, onAsk }: { data: any; busy: string | null; onAsk: () => void }) {
  const [exact, setExact] = useState(false)
  const p = data.preview
  const why = data.off ? 'The AI expert is switched off, so nothing can be sent' : !data.configured ? 'The expert is not set up here, so nothing can be sent' : !data.can.ask ? 'Only the owner or an admin can send this' : !data.ready ? 'Drop a year of energy bills on Records first' : undefined
  return (
    <Why id="suggestions-ask" label={data.configured ? 'Ask the expert' : data.off ? 'Ask the expert (switched off)' : 'Ask the expert (not set up here)'}>
      <div style={{ display: 'grid', gap: 10 }}>
        {data.off && <p style={{ margin: 0 }} data-testid="suggestions-off"><strong>Switched off for now.</strong> Tested on 200 past plants, it matched the assessors' advice less often than the engine's own list, which works without it.</p>}
        <p style={{ margin: 0 }}>The expert is an AI model run by Anthropic. It picks from the engine's list and says why. It writes no figure, and nothing is sent until you press the button below.</p>
        <div className="sg-two">
          <div><strong>What goes</strong><ul className="sg-list" data-testid="suggestions-goes">{p.goes.map((g: string) => <li key={g}>{g}</li>)}</ul></div>
          <div><strong>What stays here</strong><ul className="sg-list" data-testid="suggestions-stays">{p.leftOut.groups.map((g: any) => <li key={g.what}>{g.what}: {g.some.join(', ')}{g.count > g.some.length ? ` and ${g.count - g.some.length} more` : ''}</li>)}<li>{p.leftOut.never}</li></ul></div>
        </div>
        <button type="button" className="ds-opener" style={{ justifySelf: 'start' }} aria-expanded={exact} onClick={() => setExact((x) => !x)}>{exact ? 'Hide the exact text' : 'Show the exact text'}</button>
        {exact && <pre className="sg-exact" data-testid="suggestions-exact">{`${p.exact.instructions}\n\n${JSON.stringify(p.exact.sent, null, 1)}`}</pre>}
        <div><Button busy={busy === 'ask'} disabled={!!why || !!busy} disabledReason={why} onClick={onAsk}>Send this to the expert</Button></div>
      </div>
    </Why>
  )
}

export function Suggestions({ onSaved }: { onSaved: () => void }) {
  const { data, setData, error, setError, reload } = useWs<any>('/expert')
  useWsChanged(reload)
  const [choices, setChoices] = useState<Record<number, Choice>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  if (!data) return error ? <Problem error={error} /> : null
  const run = data.run, list: any[] = data.suggestions, drafts = list.filter((s) => s.status === 'draft'), decided = list.filter((s) => s.status !== 'draft')
  const chosen = drafts.filter((s) => choices[s.id]), unsaid = chosen.filter((s) => !choices[s.id].accept && !choices[s.id].reason.trim())
  const go = async (what: 'work-out' | 'ask' | 'save', body: unknown) => {
    setBusy(what); setNote(null)
    try {
      const d = await ws.post(`/expert/${what}`, body)
      setData(d); setChoices({}); setError(null)
      if (d.saved) { setNote(`Saved: ${d.saved.accepted} accepted${d.saved.accepted ? ', now among the cuts as Proposed' : ''}; ${d.saved.rejected} rejected.`); onSaved() }
    } catch (e: any) { setError(e.message); if (what !== 'save') reload() } finally { setBusy(null) }
  }
  const from = !run ? null
    : run.kind === 'recorded' ? <div className="ds-callout" role="alert" data-testid="suggestions-recorded"><span><strong>Recorded reply, for testing.</strong> This is not the expert's answer. The $ and kg are the engine's.</span></div>
      : run.kind === 'engine' ? <p style={quiet} data-testid="suggestions-engine">The engine's own list, {day(run.at)}. No expert was asked. It is what past plants{list.some((s) => s.engine?.told?.trade) ? ' in your trade' : ''} were told most often, with each $ and kg worked from your bills.</p>
        : <p style={quiet} data-testid="suggestions-expert">Picked by the expert from the engine's list, {day(run.at)}. Each $ and kg is the engine's.</p>
  const asks: any[] = data.missing
  // With bills on record and no list worked out yet, the list itself is the next step: the records come with it.
  const more: ReactNode = asks.length > 0 && (!!run || !data.ready) && (
    <Why id="suggestions-records" label={`Records that would help (${asks.length})`} open={!data.ready}>
      <ul className="sg-list">{asks.map((a) => <li key={a.code} data-testid={`asks-${a.code}`}><strong>{a.record}.</strong> {a.unlocks} <Link className="ds-link" href={PLACE[a.where][0]}>{PLACE[a.where][1]}</Link></li>)}</ul>
    </Why>
  )
  return (
    <Section title="Suggestions" id="plan-suggestions" aside={run && drafts.length ? `${drafts.length} to decide` : null}>
      <Problem error={error} onClose={() => setError(null)} />
      {note && <p role="status" style={{ margin: 0, color: 'var(--ds-green-ink)' }}>{note}</p>}
      {data.failed && <div className="ds-callout" role="alert"><span>The last try, {day(data.failed.at)}, kept nothing: {data.failed.why ?? 'no reason was given'}</span></div>}
      {from}
      {!run && !data.ready && <p style={quiet}>Nothing to work from yet.</p>}
      {drafts.length > 0 && <div className="sg-cards">{(all ? drafts : drafts.slice(0, FIRST)).map((s) => <Card key={s.id} s={s} year={data.year} past={data.past} recorded={run.kind === 'recorded'} mayDecide={data.can.decide} choice={choices[s.id]} onChoose={(c) => setChoices((had) => { const next = { ...had }; if (c) next[s.id] = c; else delete next[s.id]; return next })} />)}</div>}
      {drafts.length > FIRST && <button type="button" className="ds-opener" style={{ alignSelf: 'flex-start' }} aria-expanded={all} onClick={() => setAll((x) => !x)}>{all ? 'Show fewer' : `Show all ${drafts.length}`}</button>}
      {chosen.length > 0 && (
        <div className="sg-save">
          <Button variant="primary" busy={busy === 'save'} disabled={!!busy || unsaid.length > 0} disabledReason={unsaid.length ? 'Say why for each one you reject' : undefined}
            onClick={() => go('save', { run: run.id, decisions: chosen.map((s) => ({ suggestion: s.id, accept: choices[s.id].accept, ...(choices[s.id].reason.trim() ? { reason: choices[s.id].reason.trim() } : {}) })) })}>Save {chosen.length} {chosen.length === 1 ? 'decision' : 'decisions'}</Button>
          <Button onClick={() => setChoices({})}>Clear</Button>
          <span style={quiet}>Each is decided once.</span>
        </div>
      )}
      {decided.length > 0 && <Why id="suggestions-decided" label={`Decided (${decided.length})`}><div className="sg-cards">{decided.map((s) => <Card key={s.id} s={s} year={data.year} past={data.past} recorded={run.kind === 'recorded'} mayDecide={false} choice={undefined} onChoose={() => {}} />)}</div></Why>}
      {data.can.decide && data.ready && <div><Button size="small" busy={busy === 'work-out'} disabled={!!busy} onClick={() => go('work-out', {})}>{run ? 'Work the list out again' : 'Work out the list'}</Button></div>}
      {data.can.decide && <AskTheExpert data={data} busy={busy} onAsk={() => go('ask', { seen: data.preview.stamp })} />}
      {more}
    </Section>
  )
}
