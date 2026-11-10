'use client'

// Cases (E07): the project's cases. Yours first, then everyone else's, each
// with its latest answer (a copy with its change against the Base case).
// Search finds a person or a case.

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ErrorCard } from '@/components/lcapix/ds'
import { useShellData } from '@/lib/shell/use-shell'
import { useProjectCases } from '@/lib/project/use-project-cases'
import { FU_REASON } from '@/lib/workspace/run-gate'
import { answerOf, casesHeader, changeVsBase, costChangeVsBase, costOf, matchesSearch, splitCases, type CaseSummary } from '@/lib/project/cases-view'

export function CasesPage() {
  const params = useParams()
  const projectId = Number(params.projectId)
  const { profile } = useShellData()
  const userId = profile?.id ?? -1
  const { data, error, reload } = useProjectCases(projectId)
  const [q, setQ] = useState('')

  const split = useMemo(() => (data ? splitCases(data.cases, userId) : { mine: [], others: [] }), [data, userId])
  if (error) {
    return (
      <div className="np">
        <ErrorCard title="The cases did not load" cause={error} onRetry={reload} />
      </div>
    )
  }
  if (!data) {
    return (
      <div className="np" role="status" style={{ color: 'var(--ds-text-2)' }}>
        Loading the cases…
      </div>
    )
  }

  const scope = [data.project.lcia_method, data.project.region_code].filter(Boolean).join(' · ') || null
  const base = data.cases.find((c) => c.case_type === 'base')
  const others = split.others.filter((c) => matchesSearch(c, q))
  const mine = split.mine.filter((c) => matchesSearch(c, q))
  const caseHref = (c: CaseSummary) => `/project/${projectId}/case/${c.case_id}`

  return (
    <div className="np pc">
      <header className="pc-head">
        <div style={{ flex: 1, minWidth: 260 }}>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--ds-text-2)' }}>{data.project.project_name}</p>
          <h1 className="ds-title" style={{ margin: '2px 0 0', display: 'flex', alignItems: 'baseline', gap: 14, flexWrap: 'wrap' }}>
            Cases{' '}
            <span style={{ fontSize: 15, fontWeight: 400, color: 'var(--ds-text-2)' }}>
              {casesHeader({ all: data.cases.length, mine: split.mine.length, others: split.others.length }, scope)}
            </span>
          </h1>
        </div>
        <label className="pc-search">
          <span className="ds-sr-only">Find a person or case</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input value={q} placeholder="Find a person or case" onChange={(e) => setQ(e.target.value)} />
        </label>
        <Link href={`/project/${projectId}/case/new`} className="ds-btn ds-btn--primary">
          + New case
        </Link>
      </header>

      {!data.project.functional_unit?.trim() && base && (
        // The project's functional unit is what a result is per: without one nothing runs. It is set in the base case's Goal & scope.
        <p role="status" style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--ds-text-2)' }}>
          {`Can't run yet. ${FU_REASON}`}{' '}
          <Link href={`/project/${projectId}/case/${base.case_id}?goal=open`} style={{ fontWeight: 600 }}>
            Set it
          </Link>
        </p>
      )}

      <section aria-labelledby="mine-h">
        <h2 id="mine-h" className="ds-section-label">
          Your cases · {mine.length}
        </h2>
        {mine.length ? (
          <div className="pc-mine">
            {mine.map((c) => (
              <CaseRow key={c.case_id} c={c} base={base} href={caseHref(c)} />
            ))}
          </div>
        ) : (
          <p className="np-sub" style={{ margin: '8px 0 0' }}>
            None yet. <Link className="ds-link" href={`/project/${projectId}/case/new`}>+ New case</Link>
          </p>
        )}
      </section>

      {split.others.length > 0 && (
        <section aria-labelledby="others-h" style={{ marginTop: 26 }}>
          <h2 id="others-h" className="ds-section-label">
            Other members&apos; cases · {split.others.length}
          </h2>
          {others.length ? (
            <div className="pc-mine">
              {others.map((c) => (
                <CaseRow key={c.case_id} c={c} base={base} href={caseHref(c)} by={c.author ?? 'Someone'} />
              ))}
            </div>
          ) : (
            <p className="np-sub" style={{ margin: '8px 0 0' }}>
              Nothing here matches “{q.trim()}”.
            </p>
          )}
        </section>
      )}
    </div>
  )
}

function CaseRow({ c, base, href, by }: { c: CaseSummary; base: CaseSummary | undefined; href: string; by?: string }) {
  const answer = answerOf(c)
  const change = c.case_type !== 'base' ? changeVsBase(c, base) : null
  // Cost per case beside its carbon, and a what-if's cost change beside its carbon change (demo review, screen 2).
  const cost = costOf(c)
  const costChange = c.case_type !== 'base' ? costChangeVsBase(c, base) : null
  const per = c.reference_flow_unit?.trim() || null
  const line = [by, c.description || (c.case_type === 'base' ? 'The base case' : 'A what-if'), c.latest_run ? `Run #${c.latest_run.run_id}` : 'not run yet']
    .filter(Boolean)
    .join(' · ')
  return (
    <Link href={href} className="pc-mine-card ds-focusable">
      <span style={{ flex: 1, minWidth: 0 }}>
        <strong style={{ display: 'block', fontSize: 18 }}>{c.case_name}</strong>
        <span style={{ fontSize: 14, color: 'var(--ds-text-2)' }}>{line}</span>
      </span>
      {(change || costChange) && (
        <span style={{ display: 'grid', gap: 4, justifyItems: 'end' }}>
          {change && change !== 'Same' && <span className="pc-change">{change} CO₂-eq</span>}
          {costChange && costChange !== 'Same' && <span className="pc-change">{costChange}</span>}
          {(change === 'Same' || costChange === 'Same') && (
            <span style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>
              {change === 'Same' && costChange === 'Same' ? 'Same carbon and cost' : change === 'Same' ? 'Same carbon' : 'Same cost'}
            </span>
          )}
        </span>
      )}
      <span style={{ textAlign: 'right' }}>
        <span className="ds-mono" style={{ display: 'block', fontSize: 28, fontWeight: 600 }}>
          {answer ?? '–'}
        </span>
        <span style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>kg CO₂-eq{per ? ` per ${per}` : ''}</span>
      </span>
      <span style={{ textAlign: 'right', minWidth: 72 }}>
        <span className="ds-mono" style={{ display: 'block', fontSize: 28, fontWeight: 600 }}>
          {cost ?? '–'}
        </span>
        <span style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>{cost ? `cost${per ? ` per ${per}` : ''}` : 'no cost'}</span>
      </span>
    </Link>
  )
}
