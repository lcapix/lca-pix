'use client'

// The chart of accounts (V2 Phase 2h): each account with its type, the US GAAP
// reporting line it rolls into, and for a cost of goods account the line of
// IRS Form 1125-A it feeds. Retired accounts stay, marked, with their history.
// Phase 10a (interim, redesigned under D7): accounts added and edited; the
// plant's own chart as its system exports it, each account mapped once onto
// these books'; facilities and cost centres added, cost centres edited.

import { useState } from 'react'
import { Button, SavedLine } from '@/components/lcapix/ds'
import { csvRows } from '@/lib/books/csv'
import { COST_CATEGORIES } from '@/lib/ledger/starting-chart'
import { ActionForm, useOptions } from './action-form'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow } from './books-shared'
import { BooksTable } from './books-table'
import { elementLabel } from './statements-page'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Account = { account_id: number; account_number: string; account_name: string; account_type: string; normal_balance: string; gaap_element: string | null; form_1125a_line: number | null; cost_category: string | null; is_active: boolean }
type PlantAccount = { plant_account_id: number; source_system: string; source_code: string; source_name: string; source_type: string | null; account_id: number | null; account_number: string | null; account_name: string | null }
type Facility = { facility_id: number; facility_name: string; naics_code: string | null; region_code: string | null; is_active: boolean }
type Centre = { cost_center_id: number; facility_id: number; facility_name: string; code: string; center_name: string; center_kind: string; is_active: boolean; is_default: boolean }

const TYPES = ['asset', 'liability', 'equity', 'income', 'expense'].map((t) => ({ value: t, label: t }))
const CATEGORIES = COST_CATEGORIES.map(([value, label]) => ({ value, label }))
const categoryLabel = (id: string | null) => CATEGORIES.find((c) => c.value === id)?.label ?? 'none'
const KINDS = ['production', 'service', 'administration'].map((t) => ({ value: t, label: t }))
const SYSTEMS = [
  { value: 'quickbooks', label: 'QuickBooks' },
  { value: 'xero', label: 'Xero' },
  { value: 'sage', label: 'Sage' },
  { value: 'netsuite', label: 'NetSuite' },
  { value: 'other', label: 'Other' },
]

export function AccountsPage() {
  const read = useBooksApi<{ accounts: Account[] }>('/api/books/accounts')
  const plant = useBooksApi<{ plant_accounts: PlantAccount[] }>('/api/books/plant-accounts')
  const facilities = useBooksApi<{ facilities: Facility[] }>('/api/books/facilities')
  const centres = useBooksApi<{ cost_centers: Centre[] }>('/api/books/cost-centers')
  const accountOpts = useOptions<Account>('/api/books/accounts', 'accounts', (a) => ({ value: String(a.account_id), label: `${a.account_number} ${a.account_name}` }))
  const list = read.data?.accounts ?? []
  const [editing, setEditing] = useState<Account | null>(null)
  const [editingCentre, setEditingCentre] = useState<Centre | null>(null)
  const map = useBooksAction()
  const [mapped, setMapped] = useState<string | null>(null)
  const [picked, setPicked] = useState<Record<number, string>>({})

  const mapTo = async (p: PlantAccount, accountId: string) => {
    setMapped(null)
    const r = await map.run(`/api/books/plant-accounts/${p.plant_account_id}`, 'PUT', { account_id: accountId ? Number(accountId) : null })
    if (r.ok) {
      setMapped(`${p.source_name} ${accountId ? 'mapped' : 'unmapped'}.`)
      await plant.reload()
    }
  }

  return (
    <BooksFrame
      title="Chart of accounts"
      meta={read.data ? `${list.length} accounts` : undefined}
      refused={read.refused}
      error={read.error}
      onRetry={read.reload}
      loading={read.loading && !read.data}
    >
      <BooksSection title="Accounts">
        <BooksTable
          empty="No accounts yet: set the books up first, under The books."
          head={['Number', 'Account', 'Type', 'Cost category', 'Reports under', 'Tax form line (1125-A)', '']}
          rows={list.map((a) => [
            a.account_number,
            <span key="n">
              {a.account_name}
              {!a.is_active && (
                <span className="ds-flag" style={{ marginLeft: 8 }}>
                  Retired
                </span>
              )}
            </span>,
            `${a.account_type}${a.normal_balance !== (a.account_type === 'asset' || a.account_type === 'expense' ? 'debit' : 'credit') ? ' (contra)' : ''}`,
            categoryLabel(a.cost_category),
            elementLabel(a.gaap_element),
            a.form_1125a_line ? `line ${a.form_1125a_line}` : 'none',
            <Button key="e" size="small" onClick={() => setEditing(a)} aria-label={`Edit ${a.account_number} ${a.account_name}`}>
              Edit
            </Button>,
          ])}
        />
        {editing && (
          <ActionForm
            title={`Edit ${editing.account_number} ${editing.account_name}`}
            note="Its number and history stay; retiring it keeps its entries."
            url={`/api/books/accounts/${editing.account_id}`}
            method="PUT"
            submitLabel="Save the account"
            fields={[
              { name: 'account_name', label: 'Name', initial: editing.account_name, required: true, width: 260 },
              { name: 'gaap_element', label: 'Reports under', initial: editing.gaap_element ?? '', width: 260, placeholder: 'AccountsPayableCurrent', hint: 'The accounting taxonomy’s own name for the line (US GAAP).' },
              {
                name: 'form_1125a_line',
                label: 'Form 1125-A line',
                kind: 'id',
                options: [2, 3, 4, 5].map((n) => ({ value: String(n), label: `line ${n}` })),
                initial: editing.form_1125a_line ? String(editing.form_1125a_line) : '',
              },
              { name: 'is_active', label: 'Active', kind: 'checkbox', initial: editing.is_active ? 'true' : 'false' },
              ...(editing.account_type === 'expense' || editing.account_type === 'income'
                ? [
                    {
                      name: 'cost_category',
                      label: 'Cost category',
                      kind: 'select' as const,
                      options: CATEGORIES,
                      initial: editing.cost_category ?? '',
                      hint: 'What this cost is. Left blank, the coverage panel lists the account as not in a category.',
                    },
                  ]
                : []),
            ]}
            shape={(b) =>
              editing.account_type === 'expense' || editing.account_type === 'income' ? { ...b, cost_category: b.cost_category ?? null } : b
            }
            onCancel={() => setEditing(null)}
            onDone={async () => {
              setEditing(null)
              await read.reload()
              return 'Account saved.'
            }}
          />
        )}
        <ActionForm
          title="Add an account"
          url="/api/books/accounts"
          submitLabel="Add the account"
          fields={[
            { name: 'account_number', label: 'Number', required: true, width: 110 },
            { name: 'account_name', label: 'Name', required: true, width: 260 },
            { name: 'account_type', label: 'Type', kind: 'select', options: TYPES, required: true },
            {
              name: 'normal_balance',
              label: 'Normal side',
              kind: 'select',
              options: [
                { value: 'debit', label: 'debit' },
                { value: 'credit', label: 'credit' },
              ],
              hint: "Left empty: the type's own side; a contra account names the other.",
            },
            { name: 'gaap_element', label: 'Reports under', width: 260, hint: 'The accounting taxonomy’s own name for the line (US GAAP).' },
            {
              name: 'cost_category',
              label: 'Cost category',
              kind: 'select',
              options: CATEGORIES,
              hint: 'Only an income or expense account carries one. A new account stays uncategorised until you pick one.',
            },
          ]}
          onDone={async () => {
            await read.reload()
            return 'Account added.'
          }}
        />
      </BooksSection>

      <BooksSection title="The plant's own chart">
        {mapped && <SavedLine>{mapped}</SavedLine>}
        {map.error && (
          <p role="alert" style={{ color: 'var(--ds-error)' }}>
            {map.error}
          </p>
        )}
        <BooksTable
          empty="The plant's chart is not in yet. Bring it in from its accounting system's export, then map each account once."
          head={['System', 'Number', 'Name', 'Type', 'Posts to', '']}
          rows={(plant.data?.plant_accounts ?? []).map((p) => [
            p.source_system,
            p.source_code,
            p.source_name,
            p.source_type ?? 'not known',
            <select
              key="m"
              className="ds-input"
              aria-label={`Map ${p.source_name}`}
              value={picked[p.plant_account_id] ?? (p.account_id ? String(p.account_id) : '')}
              onChange={(e) => setPicked((cur) => ({ ...cur, [p.plant_account_id]: e.target.value }))}
              style={{ width: 240 }}
            >
              <option value="">Not mapped</option>
              {accountOpts.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>,
            <Button
              key="s"
              size="small"
              busy={map.busy}
              disabled={(picked[p.plant_account_id] ?? String(p.account_id ?? '')) === String(p.account_id ?? '')}
              onClick={() => void mapTo(p, picked[p.plant_account_id])}
              aria-label={`Save where ${p.source_name} posts`}
            >
              Save
            </Button>,
          ])}
        />
        <PlantChartImport onDone={plant.reload} />
      </BooksSection>

      <BooksSection title="Facilities">
        <BooksTable
          empty="No facilities yet."
          head={['Facility', 'NAICS', 'Grid subregion', 'Active']}
          rows={(facilities.data?.facilities ?? []).map((f) => [f.facility_name, f.naics_code ?? 'not known', f.region_code ?? 'not known', f.is_active ? 'yes' : 'no'])}
        />
        <ActionForm
          title="Add a facility"
          note="Its NAICS code finds its peers; its eGRID subregion sets its grid's carbon (both can be set later on Carbon)."
          url="/api/books/facilities"
          submitLabel="Add the facility"
          fields={[
            { name: 'facility_name', label: 'Name', required: true, width: 260 },
            { name: 'naics_code', label: 'NAICS code', width: 120, placeholder: '332813' },
            { name: 'region_code', label: 'eGRID subregion', width: 120, placeholder: 'RFCW' },
          ]}
          onDone={async () => {
            await facilities.reload()
            return 'Facility added.'
          }}
        />
      </BooksSection>

      <BooksSection title="Cost centres">
        <BooksTable
          empty="No cost centres yet."
          head={['Code', 'Cost centre', 'Facility', 'Kind', 'Default', 'Active', '']}
          rows={(centres.data?.cost_centers ?? []).map((c) => [
            c.code,
            c.center_name,
            c.facility_name,
            c.center_kind,
            c.is_default ? 'default' : '',
            c.is_active ? 'yes' : 'no',
            <Button key="e" size="small" onClick={() => setEditingCentre(c)} aria-label={`Edit ${c.code} ${c.center_name}`}>
              Edit
            </Button>,
          ])}
        />
        {editingCentre && (
          <ActionForm
            title={`Edit ${editingCentre.code} ${editingCentre.center_name}`}
            url={`/api/books/cost-centers/${editingCentre.cost_center_id}`}
            method="PUT"
            submitLabel="Save the cost centre"
            fields={[
              { name: 'center_name', label: 'Name', initial: editingCentre.center_name, required: true },
              { name: 'center_kind', label: 'Kind', kind: 'select', options: KINDS, initial: editingCentre.center_kind },
              { name: 'is_active', label: 'Active', kind: 'checkbox', initial: editingCentre.is_active ? 'true' : 'false' },
            ]}
            shape={(b) => b}
            onCancel={() => setEditingCentre(null)}
            onDone={async () => {
              setEditingCentre(null)
              await centres.reload()
              return 'Cost centre saved.'
            }}
          />
        )}
        <ActionForm
          title="Add a cost centre"
          url="/api/books/cost-centers"
          submitLabel="Add the cost centre"
          fields={[
            {
              name: 'facility_id',
              label: 'Facility',
              kind: 'id',
              options: (facilities.data?.facilities ?? []).map((f) => ({ value: String(f.facility_id), label: f.facility_name })),
              required: true,
            },
            { name: 'code', label: 'Code', required: true, width: 110 },
            { name: 'center_name', label: 'Name', required: true },
            { name: 'center_kind', label: 'Kind', kind: 'select', options: KINDS },
          ]}
          onDone={async () => {
            await centres.reload()
            return 'Cost centre added.'
          }}
        />
      </BooksSection>
    </BooksFrame>
  )
}

/** The plant's chart from its system's CSV export: the columns named once, read in the browser, sent as rows. */
function PlantChartImport({ onDone }: { onDone: () => Promise<void> }) {
  const [system, setSystem] = useState('quickbooks')
  const [cols, setCols] = useState({ name: 'Account Name', number: 'Number', type: 'Type', detail_type: 'Detail Type' })
  const [file, setFile] = useState<File | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const send = useBooksAction()
  const bring = async () => {
    setProblem(null)
    setDone(null)
    if (!file) return setProblem('Choose the chart export (CSV).')
    const [head, ...body] = csvRows(await file.text())
    if (!head) return setProblem('The file is empty.')
    const at = (name: string) => head.findIndex((h) => h.trim().toLowerCase() === name.trim().toLowerCase())
    const iName = at(cols.name)
    if (iName < 0) return setProblem(`The file has no column "${cols.name}".`)
    const [iNum, iType, iDetail] = [at(cols.number), at(cols.type), at(cols.detail_type)]
    const accounts = body
      .map((r) => ({
        name: (r[iName] ?? '').trim(),
        number: iNum >= 0 ? (r[iNum] ?? '').trim() || null : null,
        type: iType >= 0 ? (r[iType] ?? '').trim() || null : null,
        detail_type: iDetail >= 0 ? (r[iDetail] ?? '').trim() || null : null,
      }))
      .filter((a) => a.name)
    if (!accounts.length) return setProblem('No accounts in the file.')
    const r = await send.run('/api/books/plant-accounts', 'POST', { source_system: system, accounts })
    if (r.ok) {
      setDone(`${accounts.length} accounts read; the ones not here before were added.`)
      setFile(null)
      await onDone()
    }
  }
  return (
    <form
      className="ds-card ds-card-pad"
      style={{ marginTop: 8 }}
      aria-label="Bring in the plant's chart"
      onSubmit={(e) => {
        e.preventDefault()
        void bring()
      }}
      // Enter in a field does not send it: only its button does.
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault()
      }}
    >
      <h3 style={{ margin: '0 0 4px', fontSize: 15 }}>Bring in the plant&apos;s chart</h3>
      <p style={{ margin: '0 0 8px', color: 'var(--ds-text-2)', fontSize: 13, maxWidth: 720 }}>
        The chart its accounting system exports, as CSV. QuickBooks Online&apos;s chart import uses Account Name, Type, Detail Type and Number; another system&apos;s
        export names the same things its own way.
      </p>
      <FormRow>
        <Field label="System">
          {(id) => (
            <select id={id} className="ds-input" value={system} onChange={(e) => setSystem(e.target.value)}>
              {SYSTEMS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="File">{(id) => <input id={id} type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field>
        {(
          [
            ['name', 'Name column'],
            ['number', 'Number column'],
            ['type', 'Type column'],
            ['detail_type', 'Detail type column'],
          ] as const
        ).map(([k, label]) => (
          <Field key={k} label={label}>
            {(id) => <input id={id} className="ds-input" value={cols[k]} onChange={(e) => setCols((c) => ({ ...c, [k]: e.target.value }))} style={{ width: 150 }} />}
          </Field>
        ))}
      </FormRow>
      {(problem || send.error) && (
        <p role="alert" style={{ color: 'var(--ds-error)', margin: '12px 0 0' }}>
          {problem ?? send.error}
        </p>
      )}
      {done && <SavedLine>{done}</SavedLine>}
      <div style={{ marginTop: 12 }}>
        <Button type="submit" variant="primary" busy={send.busy}>
          Bring it in
        </Button>
      </div>
    </form>
  )
}
