'use client'

// Analytics for one case (V2 Phase 2h; Shreya, 2026-10-22: the commercial
// version keeps per-case analysis, in the new design). Its latest completed
// run: the climate result and its cost side by side, the steps that carry
// the climate result, every impact category on its own (different units are
// never added into one score, ISO 14044 4.4), and the cost by kind. Pick
// another case at the top; download the categories as CSV, or print.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { BigValue, Button, Card, EmptyState, ErrorCard, PageHeader, SectionLabel } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { carbonPerDollar, climateHotspots, costRows } from '@/lib/analytics/case-view'
import { gwpUnit } from '@/lib/analytics/derive'
import { useAnalytics } from '@/lib/analytics/use-analytics'
import { cents, co2Unit, fixed, share } from '@/lib/ui/format'

type CaseOption = { case_id: number; case_name: string; case_type: string }

export function CaseAnalyticsPage() {
  const params = useParams<{ projectId: string }>()
  const projectId = String(params?.projectId ?? '')
  const search = useSearchParams()
  const router = useRouter()
  const caseId = search?.get('caseId') ?? null
  const a = useAnalytics(projectId, caseId)
  const [options, setOptions] = useState<CaseOption[]>([])
  useEffect(() => {
    void apiRequest(`/api/projects/${projectId}/cases`)
      .then((r) => r.json())
      .then((d) => setOptions((d.cases ?? []).map((c: any) => ({ case_id: Number(c.case_id), case_name: String(c.case_name), case_type: String(c.case_type) }))))
      .catch(() => {})
  }, [projectId])

  const d = a.assessmentData[0]
  const breadcrumb = (
    <>
      <Link href="/home">Projects</Link> / <Link href={`/project/${projectId}`}>{a.projectName || 'Project'}</Link> / Analytics
    </>
  )
  const picker =
    options.length > 1 ? (
      <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="ds-label" style={{ margin: 0 }}>
          Case
        </span>
        <select
          className="ds-input"
          value={d?.caseId ?? caseId ?? ''}
          onChange={(e) => router.push(`/project/${projectId}/analytics?caseId=${e.target.value}`)}
        >
          {options.map((o) => (
            <option key={o.case_id} value={String(o.case_id)}>
              {o.case_name}
            </option>
          ))}
        </select>
      </label>
    ) : null

  if (a.isLoading) {
    return (
      <>
        <PageHeader breadcrumb={breadcrumb} title="Analytics" />
        <div className="ds-content">
          <div className="ds-card ds-card-pad" aria-busy="true">
            Loading the case…
          </div>
        </div>
      </>
    )
  }
  if (!d) {
    return (
      <>
        <PageHeader breadcrumb={breadcrumb} title="Analytics" actions={picker} />
        <div className="ds-content">
          {a.authError ? (
            <ErrorCard title="Sign in to see the analytics" cause={a.errorMessage} />
          ) : (
            <div className="ds-card">
              <EmptyState
                line={a.errorMessage || 'Run an assessment of this case to see its analytics.'}
                action={
                  <a className="ds-btn" href={`/project/${projectId}`}>
                    Back to the project
                  </a>
                }
              />
            </div>
          )}
        </div>
      </>
    )
  }

  const hot = climateHotspots(d)
  const unit = co2Unit(gwpUnit(d.categories))
  const costs = costRows(d.costs)
  const costTotal = costs.reduce((t, c) => t + c.amount, 0)
  const perDollar = carbonPerDollar(d)
  return (
    <>
      <PageHeader
        breadcrumb={breadcrumb}
        title="Analytics"
        meta={d.caseName}
        actions={
          <>
            {picker}
            <Button size="small" onClick={a.handleExportCSV}>
              Download CSV
            </Button>
            <Button size="small" onClick={a.handleExportPDF}>
              Print
            </Button>
          </>
        }
      />
      <div className="ds-content">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 16 }}>
          <Card>
            <SectionLabel>Climate</SectionLabel>
            <BigValue value={fixed(d.totalScore, 3)} unit={unit} />
          </Card>
          <Card>
            <SectionLabel>Cost</SectionLabel>
            <BigValue value={costTotal ? cents(costTotal) : '–'} unit={costTotal ? 'USD' : 'not costed yet'} />
          </Card>
          <Card>
            <SectionLabel>Climate per dollar</SectionLabel>
            <BigValue value={perDollar === null ? '–' : fixed(perDollar, 3)} unit={perDollar === null ? 'needs both' : `${unit} per $`} />
          </Card>
        </div>

        <section aria-labelledby="hotspots">
          <SectionLabel as="h2" id="hotspots">
            Where the climate result comes from
          </SectionLabel>
          {hot.rows.length === 0 ? (
            <div className="ds-card ds-card-pad" style={{ marginTop: 8 }}>
              No step carries a climate result in this run.
            </div>
          ) : (
            <div className="ds-table-wrap" style={{ marginTop: 8, overflowX: 'auto' }}>
              <table className="ds-table">
                <thead>
                  <tr>
                    <th scope="col">Step</th>
                    <th scope="col">Tier</th>
                    <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>
                      {unit}
                    </th>
                    <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>
                      Share
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {hot.rows.map((r) => (
                    <tr key={`${r.name}-${r.type}`}>
                      <td>{r.name}</td>
                      <td>{r.type}</td>
                      <td className="ds-num">{fixed(r.value, 3)}</td>
                      <td className="ds-num">{r.share === null ? '–' : share(r.value, hot.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section aria-labelledby="categories">
          <SectionLabel as="h2" id="categories">
            Every impact category
          </SectionLabel>
          <div className="ds-table-wrap" style={{ marginTop: 8, overflowX: 'auto' }}>
            <table className="ds-table">
              <thead>
                <tr>
                  <th scope="col">Category</th>
                  <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>
                    Result
                  </th>
                  <th scope="col">Unit</th>
                </tr>
              </thead>
              <tbody>
                {d.categories.map((c) => (
                  <tr key={c.category_name}>
                    <td>{c.category_name}</td>
                    <td className="ds-num">{Math.abs(c.impact_value) !== 0 && Math.abs(c.impact_value) < 0.001 ? c.impact_value.toExponential(3) : fixed(c.impact_value, 3)}</td>
                    <td>{co2Unit(c.unit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="cost">
          <SectionLabel as="h2" id="cost">
            Cost by kind
          </SectionLabel>
          {costs.length === 0 ? (
            <div className="ds-card ds-card-pad" style={{ marginTop: 8 }}>
              No step of this case has a cost yet.
            </div>
          ) : (
            <div className="ds-table-wrap" style={{ marginTop: 8, overflowX: 'auto' }}>
              <table className="ds-table">
                <thead>
                  <tr>
                    <th scope="col">Kind</th>
                    <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>
                      Cost
                    </th>
                    <th scope="col" className="ds-num" style={{ textAlign: 'right' }}>
                      Share
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {costs.map((c) => (
                    <tr key={c.label}>
                      <td>{c.label}</td>
                      <td className="ds-num">{cents(c.amount)}</td>
                      <td className="ds-num">{share(c.amount, costTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
