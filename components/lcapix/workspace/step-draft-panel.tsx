'use client'

// A new step as a draft in the side panel (demo review, screen 12): where it
// goes, its tier, a name, and Save or Cancel. Nothing is written until Save;
// Enter in the name box does not save (explicit Save, 2026-11-01); Escape
// cancels.

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { TIER_LABEL } from '@/lib/workspace/tier-layout'
import type { StepDraft } from './step-actions'
import { FloatingPanel } from './floating-panel'

export function StepDraftPanel({
  draft,
  busy,
  error,
  onSave,
  onCancel,
}: {
  draft: StepDraft
  busy: boolean
  error: string | null
  onSave: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState('')
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => box.current?.focus(), [])
  const tier = TIER_LABEL[draft.tier]
  const ready = name.trim().length > 0

  return (
    <FloatingPanel
      label={`New ${tier.toLowerCase()}`}
      title={
        <>
          <span style={{ color: 'var(--ds-text-3)' }}>Draft · </span>
          <strong>New {tier.toLowerCase()}</strong>
        </>
      }
    >
      <div className="ws-panel-section" style={{ display: 'grid', gap: 10 }}>
        <p style={{ margin: 0, fontSize: 14, color: 'var(--ds-text-2)' }}>
          {draft.parentName ? (
            <>
              {/^[aeiou]/i.test(tier) ? 'An' : 'A'} {tier.toLowerCase()} under <strong style={{ color: 'var(--ds-text)' }}>{draft.parentName}</strong>. Nothing is saved until you
              press Save.
            </>
          ) : (
            <>The product at the top of the tree. Nothing is saved until you press Save.</>
          )}
        </p>
        <label className="ds-section-label" htmlFor="ws-draft-name" style={{ margin: 0 }}>
          Name
        </label>
        <input
          id="ws-draft-name"
          ref={box}
          className="ds-input"
          value={name}
          placeholder={draft.suggested}
          maxLength={200}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault()
            if (e.key === 'Escape') {
              e.preventDefault()
              onCancel()
            }
          }}
        />
        {error && (
          <span role="alert" style={{ fontSize: 13, color: 'var(--ds-error)' }}>
            The step was not saved: {error}
          </span>
        )}
        <span style={{ display: 'flex', gap: 8 }}>
          <Button variant="primary" busy={busy} disabled={!ready} disabledReason={ready ? undefined : 'Name the step first'} onClick={() => onSave(name)}>
            Save step
          </Button>
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        </span>
      </div>
    </FloatingPanel>
  )
}
