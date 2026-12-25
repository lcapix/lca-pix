'use client'

// T9: a ledger's debits against its credits, as lib/intake/ledger.ts checked them: whole, then by each fund, company or
// agency and journal entry, the widest first, with what each is out by. Only said, never put right.

import { Table, Why } from '@/components/lcapix/workspace/ws'
import { dollarText, type LedgerCheck as Check, type LedgerOut } from '@/lib/intake/ledger'

const count = (n: number) => n.toLocaleString('en-US')
const plural = (w: string) => (/[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`)
const away = (v: string) => `${dollarText(v.replace(/^-/, ''))} more ${v.startsWith('-') ? 'credits' : 'debits'}`
const FIRST = 10

function Outs({ what, list }: { what: string; list: LedgerOut[] }) {
  const named = (o: LedgerOut) => [o.code, o.name].filter(Boolean).join(' ') || `none named (first on row ${count(o.row)})`
  return (
    <Table
      head={[`${what[0].toUpperCase()}${what.slice(1)}`, 'Out by', 'Debits', 'Credits', 'Rows']}
      rows={list.map((o) => [named(o), away(o.difference), dollarText(o.debits), dollarText(o.credits), count(o.rows)])}
    />
  )
}

const FIRST_ACCOUNTS = 25
/** The accounts, each with its amount (debit less credit): the first few, and every other one under a fold. */
export function LedgerAccounts({ lines }: { lines: Array<{ fields: Record<string, string | number> }> }) {
  const name = (f: Record<string, string | number>) => (f.account === f.name ? String(f.name) : `${f.account} ${f.name}`)
  const table = (part: typeof lines) => <Table head={['Account', 'Debit less credit', 'Rows']} rows={part.map(({ fields: f }) => [name(f), dollarText(Number(f.amount).toFixed(2)), count(Number(f.rows ?? 1))])} />
  return (
    <section data-testid="ledger-accounts">
      <p style={{ fontSize: 13, margin: '10px 0 4px', fontWeight: 600 }}>{count(lines.length)} accounts</p>
      {table(lines.slice(0, FIRST_ACCOUNTS))}
      {lines.length > FIRST_ACCOUNTS && <Why label={`The other ${count(lines.length - FIRST_ACCOUNTS)}`}>{table(lines.slice(FIRST_ACCOUNTS))}</Why>}
    </section>
  )
}

export function LedgerCheck({ check }: { check: Check }) {
  const balances = check.difference === '0.00'
  const parts = check.by.filter((b) => b.out > 0)
  const fine = check.by.filter((b) => b.out === 0)
  return (
    <section data-testid="ledger-check" style={{ borderTop: '1px solid var(--ds-border-subtle)', padding: '12px 0' }}>
      <h3 style={{ margin: '0 0 6px', fontSize: 14, fontWeight: 600 }}>{balances ? 'Debits equal credits' : `It does not balance: ${away(check.difference)}`}</h3>
      <Table head={['Debits', 'Credits', 'Rows']} rows={[[dollarText(check.debits), dollarText(check.credits), count(check.rows)]]} />
      {check.hints.map((h) => (
        <p key={h.row} style={{ fontSize: 13, margin: '6px 0' }}>
          Row {count(h.row)}, {h.account}, {dollarText(h.amount)}: {h.half ? 'half of what it is out by, so it may be on the wrong side.' : 'exactly what it is out by, so its other side may be missing.'}
        </p>
      ))}
      {fine.map((b) => <p key={b.what} style={{ fontSize: 13, margin: '6px 0' }}>Each of the {count(b.count)} {plural(b.what)} balances.</p>)}
      {parts.map((b) => (
        <div key={b.what} data-testid={`ledger-out-${b.what.replace(/ /g, '-')}`}>
          <p style={{ fontSize: 13, margin: '10px 0 4px', fontWeight: 600 }}>{count(b.out)} of {count(b.count)} {plural(b.what)} {b.out === 1 ? 'does' : 'do'} not balance</p>
          <Outs what={b.what} list={b.list.slice(0, FIRST)} />
          {b.list.length > FIRST && (
            <Why label={`The other ${count(b.out - FIRST)}`}>
              <Outs what={b.what} list={b.list.slice(FIRST)} />
              {b.out > b.list.length ? <p>{count(b.out - b.list.length)} more, each out by less.</p> : null}
            </Why>
          )}
        </div>
      ))}
      {(!balances || parts.length > 0) && <Why>A ledger is out when the file leaves out some accounts or months, or when a row is missing or on the wrong side. The file does not say which. Nothing was added to make it balance.</Why>}
    </section>
  )
}
