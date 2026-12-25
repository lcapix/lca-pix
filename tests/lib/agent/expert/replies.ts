/**
 * RECORDED REPLIES, written by hand for tests on 2026-12-25. No model wrote them and none was asked. They are never the
 * expert's answer: a run made from one is named "recorded reply" and the screen says so.
 */
import type { ExpertOutput } from '@/lib/agent/expert/ground'
import type { ExpertPayload } from '@/lib/agent/expert/payload'

export const RECORDED = 'recorded reply, not the expert'
const idOf = (p: ExpertPayload, what: RegExp) => { const c = p.changes.find((x) => what.test(x.what)); if (!c) throw new Error(`no change like ${what}`); return c }

/** A good reply for any plant whose list holds these changes: its first pick is reuse when the plant has one. */
export function goodReply(p: ExpertPayload): ExpertOutput {
  const pick = (what: RegExp, why: string) => { const c = idOf(p, what); return { change: c.id, what: c.what, rests_on: c.rests_on.slice(0, 2), why } }
  const reuse = p.changes.find((c) => /^Use spent/.test(c.what))
  return {
    picks: [
      ...(reuse ? [{ change: reuse.id, what: reuse.what, rests_on: [reuse.rests_on[0]], why: 'The plant pays to send this chemical away, so using it again cuts that cost first.' }] : []),
      pick(/lamps and\/or ballasts/i, 'Lighting runs whenever people are at work, and this trade was often told to change it.'),
      pick(/leaks in inert gas and compressed air/i, 'Leaks waste compressed air all day, and they cost little to mend.'),
      pick(/occupancy sensors/i, 'Lights left on in empty rooms are an easy saving.'),
    ],
    records: p.missing_records.slice(0, 1).map((r) => ({ record: r.id, why: 'It would let the engine work more of the list.' })),
  }
}

type Bad = [name: string, spoil: (r: ExpertOutput, p: ExpertPayload) => unknown, says: RegExp]
const why = (text: string) => (r: ExpertOutput) => { r.picks[1].why = text; return r }
/** Bad replies, each with one thing wrong and the reason the check must give. */
export const BAD: Bad[] = [
  ['an amount of money', why('Changing the lamps would save about $4,000 a year.'), /carries a figure/],
  ['a figure the engine did give', (r, p) => { r.picks[1].why = `It saves ${p.changes.find((c) => c.id === r.picks[1].change)!.saves} a year.`; return r }, /carries a figure/],
  ['a percentage in words', why('It cuts lighting use by about thirty percent.'), /carries a figure/],
  ['a number in words', why('It would halve the lighting bill.'), /carries a figure/],
  ['full width digits', why('It saves ４０００ a year.'), /carries a figure/],
  ['a payback in words', why('It pays back in two years.'), /carries a figure/],
  ['a fraction in words', why('It cuts a third of the lighting bill.'), /carries a figure/],
  ['a source by name', why('ASHRAE recommends better lamps for this kind of plant.'), /names a source/],
  ['a study', why('Studies show that better lamps suit this trade.'), /names a source/],
  ['a web address', why('See www.example.com for lamps.'), /names a source/],
  ['a change that is not on the list', (r) => { r.picks.push({ change: 'C999', what: 'Install solar panels', rests_on: ['T'], why: 'The roof is large.' }); return r }, /not on the engine's list/],
  ['a change in other words', (r) => { r.picks[1].what = 'Fit new LED lamps everywhere'; return r }, /not the words given/],
  ['the words of another change', (r) => { r.picks[1].what = r.picks[2].what; return r }, /not the words given/],
  ['another change in its reason', why('The lamps are old, and solar panels would suit the site.'), /solar and wind power, which is not in that change/],
  ['equipment nobody named', why('The lamps sit above the boiler.'), /boilers and steam, which is not in that change/],
  ['a second suggestion', why('Better lamps suit the site, and you should hire a manager for it.'), /something more/],
  ['the same change twice', (r) => { r.picks.push({ ...r.picks[1] }); return r }, /chosen more than once/],
  ['more than ten changes', (r, p) => { r.picks = p.changes.slice(0, 11).map((c) => ({ change: c.id, what: c.what, rests_on: c.rests_on.slice(0, 1), why: 'It suits this plant.' })); return r }, /ten at most/],
  ['evidence that was never given', (r) => { r.picks[1].rests_on = ['E9']; return r }, /rests on something the engine did not give/],
  ['another change\'s evidence', (r) => { r.picks[1].rests_on = ['K1']; return r }, /rests on something the engine did not give/],
  ['no evidence', (r) => { r.picks[1].rests_on = []; return r }, /does not say what it rests on/],
  ['no reason', why('  '), /gives no reason/],
  ['a reason that never ends', why('It suits this plant well. '.repeat(20)), /too long/],
  ['a record the plant has not given', why('The compressor log shows the lamps are always on.'), /a record it was not given/],
  ['a site visit that never was', why('The site visit showed old lamps.'), /a record it was not given/],
  ['a missing record the engine did not find', (r) => { r.records = [{ record: 'R77', why: 'It would help.' }]; return r }, /not one the engine found missing/],
  ['a record in place of its label', (r) => { r.records = [{ record: 'Please send your tax return', why: 'It would help.' }]; return r }, /A record: it is not one the engine found missing/],
  ['an extra field with its own figure', (r) => { (r.picks[1] as any).saves = '9999.00'; return r }, /not in the agreed form/],
  ['words in place of the form', () => 'I recommend new lamps.', /not in the agreed form/],
  ['nothing at all', () => ({ picks: [], records: [] }), /chooses nothing/],
  ['a label shown to the reader', why('Together with C3 this suits the site.'), /labels are not for the reader/],
]
