/** V2 sprint, R11a: a product's data quality ratings as a report: the three figures, and each input's scores and reasons. */
import type { ReportDocument } from '@/lib/reports/document'
import { latestModel, productAnswer, productById } from './products'
import { INDICATORS, INDICATOR_WORDS, productQuality, scoreSaid, type Quality } from './quality'
import { simulatedSaid } from './reports'
import type { Workspace } from './types'

export function qualityReport(ws: Workspace, productId: string, o: { asOf: string }): { document: ReportDocument; quality: Quality } {
  const p = productById(ws, productId), res = productAnswer({ ...p, draft: [] }, o.asOf).saved
  const q = productQuality(ws, p, res, latestModel(p), o.asOf)
  const simulated = simulatedSaid(res, ws)
  const document: ReportDocument = {
    title: `${p.name}: data quality ratings`, eyebrow: 'By the PACT Methodology 3.0. Not verified', company: ws.company.name, mark: null,
    footer: `Not verified. ${ws.company.name}, ${o.asOf}. ${p.name}: data quality ratings`,
    lede: `${ws.company.name}. How well the data behind the footprint of ${p.name} fit it, worked out by LCAPIX on ${o.asOf}. Scores run from 1, the best, to 5.`,
    blocks: [
      ...(q.figures ? [{ kind: 'stats' as const, even: true, items: INDICATORS.map((k) => ({ value: q.figures![k].score, label: `${INDICATOR_WORDS[k].toLowerCase()}${q.figures![k].notRated === '0' ? '' : `; ${q.figures![k].notRated}% of the carbon is not rated and counts as 5`}` })) }] : []),
      ...(simulated ? [{ kind: 'p' as const, text: simulated, tone: 'warn' as const }] : []),
      { kind: 'p', text: q.said },
      ...(q.rows.length ? [{ kind: 'h' as const, text: 'Each input' }, { kind: 'table' as const, head: ['Input', '% of carbon', 'Technology', 'Place', 'Time'], rows: q.rows.map((r) => [`${r.label}. ${r.from ?? ''}`.trim(), r.share, ...INDICATORS.map((k) => scoreSaid(r.ratings[k]))]), widths: [140, 48, 104, 104, 104], right: [1] }] : []),
      ...(q.without.length ? [{ kind: 'h' as const, text: 'Not rated, as no carbon is counted' }, { kind: 'table' as const, head: ['Input', 'Why'], rows: q.without.map((x) => [x.label, x.why]), widths: [250, 250] }] : []),
      { kind: 'h', text: 'How a score is given' },
      { kind: 'p', text: `The scale is that of the ${q.source}. Technology: 1 and 2 for a maker's own figure that rests on its own data, 3 for an average for the same thing, 4 for a stand-in. Place: 1 for the site's own state (or its country, where that has none), 2 for its country or grid region, 3 for its part of the world, 4 for a world average, 5 for somewhere else. Time: 1 when the data end within a year of the footprint's last day, ${q.to}; 2, 3 and 4 within two, three and four years; 5 beyond.` },
      { kind: 'p', text: `What a record does not say is not rated, and counts as 5 in the product's figure. ${q.changed ? `A person changed ${q.changed} score${q.changed === 1 ? '' : 's'}; the reason stands beside each.` : 'No score was changed by a person.'}` },
    ],
  }
  return { document, quality: q }
}
