'use client'

// Weighing one initiative (V2 Phase 6 on screen; pilot fix, 2026-11-03): its
// net present value at the organisation's discount rate, payback, return a
// year, annualised cost, the carbon it avoids at the facility's factors and
// what each tonne avoided costs, and which input moves the answer most. The
// numbers are the route's (lib/forecast/economics.ts); nothing is worked out
// here. Changing an input weighs again only when Weigh it is pressed.

import { useEffect, useState } from 'react'
import { Button, Callout, KeyValue, SectionLabel } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { booksMoney, booksNumber } from '@/lib/books/format'
import { money, toDb } from '@/lib/exact-money'
import { FieldInput } from './action-form'
import { BooksTable } from './books-table'
import { useBooksApi } from './use-books-api'

type Economics = {
  initiative_name: string
  cost: string
  cost_basis: string
  savings_per_year: string
  assumptions: { rate: string; years: number; discount: string }
  npv: string
  payback_years: string | null
  roi_per_year: string | null
  annualised_cost: string
  carbon_avoided: { kg_co2e_per_year: string; lines: Array<{ resource: string; quantity: string; unit: string; kg_co2e: string | null; reason: string | null }> }
  cost_per_tonne_avoided: string | null
  sensitivity: Array<{ input: string; npv_low: string; npv_high: string; swing: string }>
}

const isFraction = (v: string) => /^\d+(\.\d+)?$/.test(v.trim())

export function EconomicsPanel({ initiativeId, currency, onClose }: { initiativeId: number; currency: string; onClose: () => void }) {
  const settings = useBooksApi<{ settings: { discount_rate: string | number | null } }>('/api/orgs/current/settings')
  const [rate, setRate] = useState('')
  const [years, setYears] = useState('10')
  const [taxRate, setTaxRate] = useState('')
  const [result, setResult] = useState<Economics | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const r = settings.data?.settings.discount_rate
    if (rate === '' && r !== null && r !== undefined) setRate(String(r))
  }, [settings.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const weigh = async () => {
    setProblem(null)
    if (!isFraction(rate)) return setProblem('Discount rate: a fraction, such as 0.07 for 7%.')
    if (!/^\d{1,2}$/.test(years.trim()) || Number(years) < 1) return setProblem('Years: a whole number from 1 to 50.')
    if (taxRate.trim() && !isFraction(taxRate)) return setProblem('Tax rate: a fraction, such as 0.21.')
    const q = new URLSearchParams({ rate: rate.trim(), years: years.trim() })
    if (taxRate.trim()) q.set('tax_rate', taxRate.trim())
    setBusy(true)
    try {
      const res = await apiRequest(`/api/books/initiatives/${initiativeId}/economics?${q}`)
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setResult(null)
        return setProblem(String(body?.error ?? `The books did not answer (${res.status}).`))
      }
      setResult(body.economics)
    } finally {
      setBusy(false)
    }
  }

  const tonnes = result ? toDb(money(result.carbon_avoided.kg_co2e_per_year)!.div(1000), 3) : null
  const pct = (fraction: string) => toDb(money(fraction)!.times(100), 4)
  return (
    <section className="ds-card ds-card-pad" style={{ marginTop: 8 }} aria-label="Weigh the initiative">
      <SectionLabel as="h3">{result ? `Weighing ${result.initiative_name}` : 'Weigh the initiative'}</SectionLabel>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
        <FieldInput f={{ name: 'rate', label: 'Discount rate', kind: 'number', required: true, width: 110, hint: 'A fraction: 0.07 is 7%. The organisation’s rate to start.' }} value={rate} onChange={setRate} />
        <FieldInput f={{ name: 'years', label: 'Years', kind: 'number', required: true, width: 80 }} value={years} onChange={setYears} />
        <FieldInput f={{ name: 'tax_rate', label: 'Tax rate', kind: 'number', width: 100, hint: 'Leave empty to weigh before tax.' }} value={taxRate} onChange={setTaxRate} />
        <Button variant="primary" onClick={() => void weigh()} busy={busy}>
          Weigh it
        </Button>
        <Button onClick={onClose}>Close</Button>
      </div>
      {problem && (
        <p role="alert" style={{ color: 'var(--ds-error)', margin: '12px 0 0' }}>
          {problem}
        </p>
      )}
      {result && (
        <div style={{ marginTop: 12 }}>
          <KeyValue
            rows={[
              ['Cost', `${booksMoney(result.cost, currency)} (${result.cost_basis})`],
              ['Savings a year', booksMoney(result.savings_per_year, currency)],
              [`Net present value over ${result.assumptions.years} years at ${booksNumber(pct(result.assumptions.rate), 2)}%`, booksMoney(result.npv, currency)],
              ['Payback', result.payback_years === null ? 'never: no saving a year' : `${booksNumber(result.payback_years, 2)} years`],
              ['Return a year', result.roi_per_year === null ? '–' : `${booksNumber(pct(result.roi_per_year), 1)}%`],
              ['Annualised cost', booksMoney(result.annualised_cost, currency)],
              ['Carbon avoided a year', `${booksNumber(tonnes, 3)} t CO2e`],
              [
                'Cost per tonne avoided',
                result.cost_per_tonne_avoided === null
                  ? 'not worked out: no carbon avoided'
                  : money(result.cost_per_tonne_avoided)!.isNegative()
                    ? `${booksMoney(result.cost_per_tonne_avoided, currency)} (it saves money for each tonne)`
                    : booksMoney(result.cost_per_tonne_avoided, currency),
              ],
            ]}
          />
          {result.carbon_avoided.lines.some((l) => l.reason) && (
            <Callout lead="Carbon left out:">{result.carbon_avoided.lines.filter((l) => l.reason).map((l) => `${l.resource}: ${l.reason}`).join('; ')}</Callout>
          )}
          <SectionLabel as="h3">What moves the answer most</SectionLabel>
          <BooksTable
            empty="No inputs to weigh."
            head={['Input, 10% each way', 'NPV low', 'NPV high', 'Swing']}
            numeric={[1, 2, 3]}
            rows={result.sensitivity.map((s) => [s.input, booksMoney(s.npv_low, currency), booksMoney(s.npv_high, currency), booksMoney(s.swing, currency)])}
          />
        </div>
      )}
    </section>
  )
}
