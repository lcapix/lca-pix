// One rule for every Run button (decided 2026-10-22): a run needs the study's
// functional unit, because a result is per something and cases are compared
// per the same unit; and it needs something to count. The case workspace, the
// project page's journey block and the run route all apply it, so no button
// offers a run another one refuses.

/** Why a run cannot start without a functional unit. */
export const FU_REASON = 'Set the functional unit first (Goal & scope), so the result is per something.'

/** True when the study names its functional unit (blank and whitespace are not a unit). */
export function functionalUnitSet(fu: unknown): boolean {
  return String(fu ?? '').trim() !== ''
}

export type RunBlocker = 'functional-unit' | 'steps' | 'flows' | null

/** The workspace's Run button: the functional unit first, then a step, then a flow a run counts. */
export function workspaceRunGate(input: { fuSet: boolean; stepCount: number; countedFlows: number }): {
  canRun: boolean
  blocker: RunBlocker
  reason: string | null
} {
  const blocker: RunBlocker = !input.fuSet
    ? 'functional-unit'
    : input.stepCount === 0
      ? 'steps'
      : input.countedFlows === 0
        ? 'flows'
        : null
  const reason =
    blocker === 'functional-unit'
      ? FU_REASON
      : blocker === 'steps'
        ? 'Add a step first'
        : blocker === 'flows'
          ? 'Add a counted flow first'
          : null
  return { canRun: blocker === null, blocker, reason }
}
