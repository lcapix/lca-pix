'use client'

// Goal & scope (ISO 14044 4.2) inside a case, opened from the header. The
// functional unit, boundary, goal and exclusions belong to the study and
// every case shares them; the reference flow and data basis belong to this
// case. Loading and saving are useGoalScope's (the save says exactly which
// part went through); this is the workspace's view of it. It closes once
// everything is saved, or on Cancel; a partial save keeps it open.

import { useEffect, useRef, type ReactNode } from 'react'
import { Button, ErrorCard } from '@/components/lcapix/ds'
import { HelpTip } from '@/components/lcapix/help-tip'
import { ISO_HELP } from '@/components/lcapix/iso-help'
import { BOUNDARIES, fmtScale } from '@/lib/case-editor/goal-scope'
import { useGoalScope } from '@/lib/case-editor/use-goal-scope'

export function GoalScopePanel({
  projectId,
  caseId,
  onClose,
  onRetry,
  onSaved,
}: {
  projectId: number
  caseId: number
  onClose: () => void
  /** Load it again after a failed read. */
  onRetry: () => void
  /** After a save went through (the data basis also rewrites the product's quantity). */
  onSaved: () => void
}) {
  const { form, open, saving, loadError, rootRef, set, cancel, save } = useGoalScope({
    projectId: String(projectId),
    caseId: String(caseId),
    openSignal: 1,
    onSaved,
  })

  // Closed by the hook (saved in full, or Cancel): leave the workspace.
  const wasOpen = useRef(false)
  useEffect(() => {
    if (open) wasOpen.current = true
    else if (wasOpen.current) onClose()
  }, [open, onClose])

  if (loadError) {
    return (
      <div style={{ padding: '12px 24px 0' }}>
        <ErrorCard
          title="Goal & scope did not load"
          cause={loadError}
          fix="Nothing was changed. Try again."
          onRetry={onRetry}
        />
      </div>
    )
  }
  if (!form) {
    return (
      <div role="status" style={{ padding: '12px 24px 0', fontSize: 13, color: 'var(--ds-text-2)' }}>
        Loading goal &amp; scope…
      </div>
    )
  }

  const scale = (Number(form.referenceFlow) || 0) / (Number(form.modeledOutput) || 1)
  return (
    <div ref={rootRef} style={{ padding: '12px 24px 0' }}>
      <section className="ds-card ds-card-pad" aria-label="Goal and scope">
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
            gap: 16,
          }}
        >
          <Field id="gs-fu" label="Functional unit" help={ISO_HELP.functionalUnit}>
            <input
              id="gs-fu"
              className="ds-input"
              style={{ width: '100%' }}
              value={form.functionalUnit}
              onChange={(e) => set({ functionalUnit: e.target.value })}
              placeholder="e.g. One bicycle ridden 15,000 km over 10 years"
            />
          </Field>
          <Field id="gs-boundary" label="System boundary" help={ISO_HELP.systemBoundary}>
            <select
              id="gs-boundary"
              className="ds-input"
              style={{ width: '100%' }}
              value={form.systemBoundary}
              onChange={(e) => set({ systemBoundary: e.target.value })}
            >
              {BOUNDARIES.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
          </Field>
          <Field id="gs-ref" label="Reference flow" help={ISO_HELP.referenceFlow}>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="gs-ref"
                className="ds-input ds-mono"
                style={{ width: 110 }}
                inputMode="decimal"
                value={form.referenceFlow}
                onChange={(e) => set({ referenceFlow: e.target.value })}
              />
              <input
                aria-label="Reference flow unit"
                className="ds-input"
                style={{ flex: 1, minWidth: 0 }}
                value={form.referenceFlowUnit}
                onChange={(e) => set({ referenceFlowUnit: e.target.value })}
                placeholder="unit, e.g. bike"
              />
            </div>
          </Field>
          <Field id="gs-basis" label="Data basis" help={ISO_HELP.dataBasis}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                id="gs-basis"
                className="ds-input ds-mono"
                style={{ width: 110 }}
                inputMode="decimal"
                value={form.modeledOutput}
                onChange={(e) => set({ modeledOutput: e.target.value })}
              />
              <span style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>
                {form.referenceFlowUnit.trim() || 'units'} made by the entered data
              </span>
            </div>
          </Field>
          <Field id="gs-goal" label="Goal" help={ISO_HELP.goal}>
            <textarea
              id="gs-goal"
              className="ds-input"
              rows={2}
              style={{ width: '100%', height: 'auto', resize: 'vertical' }}
              value={form.goalStatement}
              onChange={(e) => set({ goalStatement: e.target.value })}
              placeholder="Why the study is done and who will read it"
            />
          </Field>
          <Field id="gs-excl" label="Exclusions & cut-off" help={ISO_HELP.boundaryNotes}>
            <textarea
              id="gs-excl"
              className="ds-input"
              rows={2}
              style={{ width: '100%', height: 'auto', resize: 'vertical' }}
              value={form.boundaryNotes}
              onChange={(e) => set({ boundaryNotes: e.target.value })}
              placeholder="e.g. Excludes capital equipment and packaging"
            />
          </Field>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 16 }}>
          <span style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>
            Results per functional unit = case total × {form.referenceFlow || '?'} ÷ {form.modeledOutput || '?'} ={' '}
            <span className="ds-mono">× {fmtScale(scale)}</span>
            <HelpTip label="Which fields do other cases share?">{ISO_HELP.sharedScope}</HelpTip>
          </span>
          <span style={{ flex: 1 }} />
          <Button onClick={cancel}>Cancel</Button>
          <Button variant="primary" onClick={save} busy={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </section>
    </div>
  )
}

function Field({ id, label, help, children }: { id: string; label: string; help: string; children: ReactNode }) {
  return (
    <div>
      <label className="ds-label" htmlFor={id}>
        {label}
        <HelpTip label={`About ${label.toLowerCase()}`}>{help}</HelpTip>
      </label>
      {children}
    </div>
  )
}
