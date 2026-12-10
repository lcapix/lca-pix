'use client'

// People (V2 Phase 8, D8): who is in the organisation and in which role,
// joined by an emailed invitation they accept (doc 15 R6.6), with the
// invitations still waiting and a Cancel on each; the owner's two wage choices (which roles
// see wages, and whether payroll is kept line by line or as totals); and the
// organisation's data: everything as an export, or deleted with its name
// typed back. Phase 10a (interim, redesigned under D7): a person in more than
// one organisation (an accountant with clients) switches which one they act
// for; the organisation's own settings.

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { Button, Callout, Card, ConfirmDialog, ErrorCard, SavedLine } from '@/components/lcapix/ds'
import { ConfirmYou } from '@/components/lcapix/auth/confirm-you'
import { BooksFrame } from './books-frame'
import { BooksSection, Field, FormRow } from './books-shared'
import { ActionForm } from './action-form'
import { BooksTable } from './books-table'
import { downloadFromBooks, useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

type Role = 'owner' | 'admin' | 'accountant' | 'member'
type Member = { user_id: number; name: string | null; email: string; org_role: Role; added_at: string }
type Invitation = { invitation_id: number; email: string; org_role: Exclude<Role, 'owner'>; invited_by: string | null; created_at: string; expires_at: string }
type Settings = { wage_roles: string[]; payroll_detail: 'lines' | 'totals'; budget_checks: { po: string; actual: string; cumulative: string } }
type Orgs = { current: { org_id: number; org_name: string; org_role: Role }; orgs: Array<{ org_id: number; org_name: string; org_role: Role }> }

// When someone was added and when an invitation's link stops working are moments, read in the reader's own day
// (booksDate prints a ledger date as written, which for a moment late in the evening is the next day in UTC).
const localDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

const ROLES: Array<{ id: Exclude<Role, 'owner'>; label: string; what: string }> = [
  { id: 'admin', label: 'Admin', what: 'runs the books and manages people' },
  { id: 'accountant', label: 'Accountant', what: 'works in the books and takes the year-end set' },
  { id: 'member', label: 'Member', what: 'works on products and studies; no books' },
]

export function PeoplePage() {
  const router = useRouter()
  const orgs = useBooksApi<Orgs>('/api/orgs')
  const me = orgs.data?.current
  const manages = me?.org_role === 'owner' || me?.org_role === 'admin'
  const members = useBooksApi<{ members: Member[] }>(manages ? '/api/orgs/members' : null)
  const invitations = useBooksApi<{ invitations: Invitation[] }>(manages ? '/api/orgs/invitations' : null)
  // Exporting or deleting the company asks for the password again (R6.10); an account with Google only has none.
  const profile = useBooksApi<{ profile?: { signsInWith?: 'password' | 'google' } }>(me?.org_role === 'owner' ? '/api/auth/profile' : null)
  const google = profile.data?.profile?.signsInWith === 'google'
  // R6.11 (S-D3): the company's rule that owners, admins and accountants have a second factor. The owner sets it.
  const rule = useBooksApi<{ required: boolean }>(me?.org_role === 'owner' ? '/api/orgs/current/second-factor' : null)
  const [ruleOff, setRuleOff] = useState(false)
  const [rulePassword, setRulePassword] = useState('')
  const setRule = async (required: boolean) => {
    const done = await write.run('/api/orgs/current/second-factor', 'PUT', required ? { required } : { required, ...(google ? {} : { password: rulePassword }) })
    if (!done.ok) return
    setRuleOff(false)
    setRulePassword('')
    setSaved(required ? 'Owners, admins and accountants now need a second factor.' : 'The second-factor rule is off.')
    await rule.reload()
  }
  const settings = useBooksApi<{ settings: Settings }>('/api/books/settings')
  const orgSettings = useBooksApi<{ settings: { retained_earnings_account_id: number | null } }>('/api/orgs/current/settings')
  const chart = useBooksApi<{ accounts: Array<{ account_id: number; account_number: string; account_name: string; account_type: string }> }>('/api/books/accounts')
  const equity = (chart.data?.accounts ?? []).filter((a) => a.account_type === 'equity')
  const retained = orgSettings.data?.settings.retained_earnings_account_id
  const write = useBooksAction()
  const [saved, setSaved] = useState<string | null>(null)

  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Exclude<Role, 'owner'>>('accountant')
  // Inviting answers the same whatever the address: nothing here says whether they have an account.
  const invite = async () => {
    setSaved(null)
    const r = await write.run('/api/orgs/members', 'POST', { email, org_role: role })
    if (r.ok) {
      setSaved(String((r.body as any)?.message ?? `Invitation sent to ${email}.`))
      setEmail('')
      await invitations.reload()
    }
  }
  const [cancelling, setCancelling] = useState<Invitation | null>(null)
  const cancel = async () => {
    if (!cancelling) return
    const r = await write.run(`/api/orgs/invitations/${cancelling.invitation_id}`, 'DELETE')
    if (r.ok) {
      setSaved(`The invitation for ${cancelling.email} is cancelled; its link no longer works.`)
      setCancelling(null)
      await invitations.reload()
    }
  }
  const change = async (m: Member, to: Exclude<Role, 'owner'>) => {
    setSaved(null)
    const r = await write.run(`/api/orgs/members/${m.user_id}`, 'PATCH', { org_role: to })
    if (r.ok) {
      setSaved(`${m.name ?? m.email} is now ${to}.`)
      await members.reload()
    }
  }
  const [removing, setRemoving] = useState<Member | null>(null)
  const remove = async () => {
    if (!removing) return
    const r = await write.run(`/api/orgs/members/${removing.user_id}`, 'DELETE')
    if (r.ok) {
      setSaved(`${removing.name ?? removing.email} removed.`)
      setRemoving(null)
      await members.reload()
    }
  }

  const s = settings.data?.settings
  const [wageRoles, setWageRoles] = useState<string[] | null>(null)
  const [detail, setDetail] = useState<'lines' | 'totals' | null>(null)
  const roles = wageRoles ?? s?.wage_roles ?? ['owner', 'admin']
  const kept = detail ?? s?.payroll_detail ?? 'lines'
  const saveWages = async () => {
    setSaved(null)
    const r = await write.run('/api/books/settings', 'PUT', { wage_roles: roles, payroll_detail: kept })
    if (r.ok) {
      setSaved('Wage settings saved.')
      setWageRoles(null)
      setDetail(null)
      await settings.reload()
    }
  }

  const [exportOpen, setExportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [exportPassword, setExportPassword] = useState('')
  const exportAll = async () => {
    setExporting(true)
    setExportError(null)
    try {
      await downloadFromBooks('/api/orgs/current/export', 'organisation-export.zip', google ? {} : { password: exportPassword })
      setExportOpen(false)
    } catch (e: any) {
      setExportError(String(e?.message ?? e))
    } finally {
      setExporting(false)
      setExportPassword('')
    }
  }
  const [deleting, setDeleting] = useState(false)
  const [typed, setTyped] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const del = async () => {
    const r = await write.run('/api/orgs/current', 'DELETE', {
      confirm_name: typed,
      acknowledge_retention: acknowledged,
      ...(google ? {} : { password: deletePassword }),
    })
    setDeletePassword('')
    if (r.ok) router.push('/home')
  }

  return (
    <BooksFrame
      title="People"
      meta={me ? `${me.org_name} · you are its ${me.org_role}` : undefined}
      refused={settings.refused}
      error={orgs.error ?? settings.error}
      onRetry={settings.reload}
      loading={(orgs.loading && !orgs.data) || (settings.loading && !settings.data)}
    >
      {write.error && !removing && !deleting && !cancelling && <ErrorCard title="That did not go through" cause={write.error} />}
      {exportError && <ErrorCard title="The export did not download" cause={exportError} />}
      {saved && <SavedLine>{saved}</SavedLine>}

      {(orgs.data?.orgs.length ?? 0) > 1 && (
        <BooksSection title="Your organisations">
          <BooksTable
            empty="–"
            head={['Organisation', 'Your role', '']}
            rows={(orgs.data?.orgs ?? []).map((o) => [
              o.org_name,
              o.org_role,
              o.org_id === me?.org_id ? (
                'acting for it now'
              ) : (
                <Button
                  key="s"
                  size="small"
                  busy={write.busy}
                  aria-label={`Act for ${o.org_name}`}
                  onClick={async () => {
                    const r = await write.run('/api/orgs/current', 'POST', { org_id: o.org_id })
                    if (r.ok) window.location.reload()
                  }}
                >
                  Act for it
                </Button>
              ),
            ])}
          />
        </BooksSection>
      )}

      <BooksSection title="Who is in the organisation">
        {!manages ? (
          <div className="ds-card ds-card-pad" style={{ marginTop: 8 }}>
            Only the owner or an admin manages people.
          </div>
        ) : (
          <>
            <BooksTable
              empty="Nobody yet."
              head={['Name', 'Email', 'Role', 'Added', '']}
              rows={(members.data?.members ?? []).map((m) => [
                m.name ?? '–',
                m.email,
                m.org_role === 'owner' ? (
                  'owner'
                ) : (
                  <select
                    key="r"
                    className="ds-input"
                    aria-label={`Role of ${m.name ?? m.email}`}
                    value={m.org_role}
                    disabled={write.busy}
                    onChange={(e) => change(m, e.target.value as Exclude<Role, 'owner'>)}
                  >
                    {ROLES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                ),
                localDay(m.added_at),
                m.org_role === 'owner' ? (
                  ''
                ) : (
                  <Button key="x" size="small" variant="danger-quiet" onClick={() => setRemoving(m)}>
                    Remove
                  </Button>
                ),
              ])}
            />
            <h3 className="ds-label" style={{ marginTop: 16 }}>Waiting to accept</h3>
            <BooksTable
              empty="No invitations waiting."
              head={['Email', 'Role', 'Invited by', 'Link works until', '']}
              rows={(invitations.data?.invitations ?? []).map((i) => [
                i.email,
                ROLES.find((r) => r.id === i.org_role)?.label ?? i.org_role,
                i.invited_by ?? '–',
                localDay(i.expires_at),
                <Button key="c" size="small" variant="danger-quiet" aria-label={`Cancel the invitation for ${i.email}`} onClick={() => setCancelling(i)}>
                  Cancel
                </Button>,
              ])}
            />
            <FormRow>
              <Field label="Their email" hint="We email them an invitation. They join when they accept it, signing in or creating an account with this email. The link works for 7 days.">
                {(id) => <input id={id} type="email" className="ds-input" value={email} onChange={(e) => setEmail(e.target.value)} />}
              </Field>
              <Field label="As">
                {(id) => (
                  <select id={id} className="ds-input" value={role} onChange={(e) => setRole(e.target.value as Exclude<Role, 'owner'>)}>
                    {ROLES.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}: {r.what}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Button variant="primary" onClick={invite} busy={write.busy} disabled={!email.trim()} disabledReason={!email.trim() ? 'Type their email first' : undefined}>
                Send invitation
              </Button>
            </FormRow>
          </>
        )}
      </BooksSection>

      {s && (
        <>
        <BooksSection title="Organisation settings">
          <ActionForm
            key={retained ?? (equity.length ? 'chart' : 'wait')}
            note="The discount rate present values use (a fraction: 0.07 for 7%), the books' currency and the first month of their fiscal year. Currency and the fiscal year's start no longer change once the books hold an entry."
            url="/api/orgs/current/settings"
            method="PUT"
            submitLabel="Save the settings"
            fields={[
              { name: 'discount_rate', label: 'Discount rate', kind: 'number', width: 120, placeholder: '0.07' },
              { name: 'currency', label: 'Currency', width: 90, placeholder: 'USD' },
              {
                name: 'fiscal_year_start_month',
                label: 'Fiscal year starts',
                kind: 'id',
                options: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].map((m, i) => ({
                  value: String(i + 1),
                  label: m,
                })),
              },
              ...(me?.org_role === 'owner' && equity.length
                ? [
                    {
                      name: 'retained_earnings_account_id',
                      label: 'Retained earnings',
                      kind: 'id' as const,
                      hint: 'A year closes into this equity account. It stays once a year is closed into it; reopen the year to change it.',
                      initial: String(retained ?? equity.find((a) => a.account_number === '3100')?.account_id ?? equity[0].account_id),
                      options: equity.map((a) => ({ value: String(a.account_id), label: `${a.account_number} ${a.account_name}` })),
                    },
                  ]
                : []),
            ]}
            onDone={() => 'Settings saved.'}
          />
        </BooksSection>

        <BooksSection title="Budget checks">
          {me?.org_role !== 'owner' && me?.org_role !== 'admin' ? (
            <Card>
              A purchase order over its project's budget: {s.budget_checks.po}; a bill over it: {s.budget_checks.actual}; spending over it
              in total: {s.budget_checks.cumulative}. The owner or an admin changes this.
            </Card>
          ) : (
            <ActionForm
              key={JSON.stringify(s.budget_checks)}
              note="What happens when spending on a project goes over its approved budget. Stop refuses the order or bill; warn takes it and says by how much; ignore takes it quietly."
              url="/api/books/settings"
              method="PUT"
              submitLabel="Save the budget checks"
              fields={(
                [
                  ['budget_check_po', 'A purchase order over budget', s.budget_checks.po],
                  ['budget_check_actual', 'A bill over budget', s.budget_checks.actual],
                  ['budget_check_cumulative', 'Spending over budget in total', s.budget_checks.cumulative],
                ] as const
              ).map(([name, label, initial]) => ({
                name,
                label,
                kind: 'select' as const,
                required: true,
                initial,
                options: [
                  { value: 'stop', label: 'Stop it' },
                  { value: 'warn', label: 'Warn and take it' },
                  { value: 'ignore', label: 'Take it quietly' },
                ],
              }))}
              onDone={async () => {
                await settings.reload()
                return 'Budget checks saved.'
              }}
            />
          )}
        </BooksSection>

        <BooksSection title="Wages">
          {me?.org_role !== 'owner' ? (
            <Card>
              {s.wage_roles.join(', ')} see wages; payroll is kept {s.payroll_detail === 'lines' ? 'line by line' : 'as totals'}. Only the owner changes this.
            </Card>
          ) : (
            <Card>
              <fieldset style={{ border: 0, margin: 0, padding: 0 }}>
                <legend className="ds-label">Who sees wages</legend>
                {(['owner', 'admin', 'accountant'] as const).map((r) => (
                  <label key={r} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <input
                      type="checkbox"
                      checked={roles.includes(r)}
                      disabled={r === 'owner'}
                      onChange={(e) => setWageRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))}
                    />
                    {r === 'owner' ? 'Owner (always)' : r === 'admin' ? 'Admins' : 'The accountant'}
                  </label>
                ))}
              </fieldset>
              <fieldset style={{ border: 0, margin: '12px 0 0', padding: 0 }}>
                <legend className="ds-label">Payroll is kept</legend>
                {(
                  [
                    ['lines', 'Line by line: each person’s pay, from a role that sees wages'],
                    ['totals', 'As totals by account and cost centre, with their hours: no line’s words are kept, and any books role brings the journal in'],
                  ] as const
                ).map(([v, label]) => (
                  <label key={v} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                    <input type="radio" name="payroll-detail" checked={kept === v} onChange={() => setDetail(v)} />
                    {label}
                  </label>
                ))}
              </fieldset>
              <div style={{ marginTop: 12 }}>
                <Button onClick={saveWages} busy={write.busy} disabled={wageRoles === null && detail === null}>
                  Save wage settings
                </Button>
              </div>
            </Card>
          )}
        </BooksSection>
        </>
      )}

      {me?.org_role === 'owner' && rule.data && (
        <BooksSection title="Second factor">
          <Card>
            <p style={{ margin: '0 0 12px', maxWidth: 680 }}>
              {rule.data.required
                ? 'On: owners, admins and accountants sign in with a password and an authenticator app or a passkey, and set one up before the books open. Members are not asked.'
                : 'Off: anyone here may sign in with a password alone. A password without a second factor then needs 15 characters.'}
            </p>
            {rule.data.required ? (
              <Button
                variant="danger-quiet"
                onClick={() => {
                  write.clearError()
                  setRulePassword('')
                  setRuleOff(true)
                }}
              >
                Turn off
              </Button>
            ) : (
              <Button variant="primary" busy={write.busy} onClick={() => setRule(true)}>
                Turn on
              </Button>
            )}
            {!ruleOff && write.error && !deleting && !exportOpen && <p role="alert" style={{ color: 'var(--ds-danger, #b42318)', margin: '8px 0 0' }}>{write.error}</p>}
          </Card>
        </BooksSection>
      )}

      {me?.org_role === 'owner' && (
        <BooksSection title="The organisation's data">
          <Card>
            <p style={{ margin: '0 0 12px', maxWidth: 680 }}>
              Everything the organisation holds, a file per table as JSON Lines in one ZIP with a manifest of counts; passwords and tokens are
              left out. Deleting removes it all and cannot be undone: export first, and keep the records the law asks you to keep.
            </p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button
                onClick={() => {
                  setExportError(null)
                  setExportPassword('')
                  setExportOpen(true)
                }}
              >
                Export everything
              </Button>
              <Button
                variant="danger-quiet"
                onClick={() => {
                  write.clearError()
                  setTyped('')
                  setAcknowledged(false)
                  setDeletePassword('')
                  setDeleting(true)
                }}
              >
                Delete the organisation
              </Button>
            </div>
          </Card>
        </BooksSection>
      )}

      <ConfirmDialog
        open={!!removing}
        title={removing ? `Remove ${removing.name ?? removing.email}` : 'Remove'}
        consequence={write.error ?? 'They lose access to the organisation and its books at once. Their own account stays.'}
        confirmLabel="Remove"
        busy={write.busy}
        onConfirm={remove}
        onCancel={() => setRemoving(null)}
      />
      <ConfirmDialog
        open={!!cancelling}
        title={cancelling ? `Cancel the invitation for ${cancelling.email}` : 'Cancel the invitation'}
        consequence={write.error ?? 'The emailed link stops working. You can invite them again later.'}
        confirmLabel="Cancel the invitation"
        busy={write.busy}
        onConfirm={cancel}
        onCancel={() => setCancelling(null)}
      />
      <ConfirmDialog
        open={deleting}
        title={me ? `Delete ${me.org_name}` : 'Delete the organisation'}
        consequence={write.error ?? 'Its books, its projects and everyone’s place in it go, for good; people’s own accounts stay. Type its name to confirm.'}
        confirmLabel="Delete for good"
        busy={write.busy}
        onConfirm={del}
        onCancel={() => setDeleting(false)}
      >
        <label className="ds-label" htmlFor="org-delete-name" style={{ marginBottom: 0 }}>
          The organisation&apos;s name
        </label>
        <input id="org-delete-name" className="ds-input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
          The records the law asks me to keep are kept elsewhere.
        </label>
        <ConfirmYou google={google} id="org-delete-password" value={deletePassword} onChange={setDeletePassword} />
      </ConfirmDialog>
      <ConfirmDialog
        open={exportOpen}
        title={me ? `Export everything ${me.org_name} holds` : 'Export everything'}
        consequence={exportError ?? 'One ZIP with every table the organisation holds, its wages and everyone’s work included. Passwords and tokens are left out.'}
        confirmLabel="Export"
        danger={false}
        role="dialog"
        busy={exporting}
        onConfirm={exportAll}
        onCancel={() => setExportOpen(false)}
      >
        <ConfirmYou google={google} id="org-export-password" value={exportPassword} onChange={setExportPassword} />
      </ConfirmDialog>
      <ConfirmDialog
        open={ruleOff}
        title="Turn off the second-factor rule"
        consequence={write.error ?? 'Owners, admins and accountants could then open the books with a password alone. Their own second factors stay until they remove them.'}
        confirmLabel="Turn off"
        busy={write.busy}
        onConfirm={() => setRule(false)}
        onCancel={() => setRuleOff(false)}
      >
        <ConfirmYou google={google} id="org-rule-password" value={rulePassword} onChange={setRulePassword} />
      </ConfirmDialog>
      {!manages && me && (
        <Callout tone="info">Ask the owner, or an admin, to change who is in the organisation.</Callout>
      )}
    </BooksFrame>
  )
}

