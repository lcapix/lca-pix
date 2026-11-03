#!/usr/bin/env node
/**
 * deploy:v1 aliases what it deploys to lcapix.vercel.app, V1's address. It runs
 * only from V1's branch (main), so a V2 checkout can never take that address
 * (DEPLOY_RUNBOOK.md part A.5). V2 deploys through its own Vercel project
 * (docs/release/V2_RUNBOOK.md), by a push of v2-commercial.
 */
import { execFileSync } from 'node:child_process'

let branch = ''
try {
  branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim()
} catch {
  branch = ''
}
if (branch !== 'main') {
  console.error(`deploy:v1 refused: it publishes to lcapix.vercel.app (V1) and runs only on V1's branch, main; this checkout is on "${branch || 'unknown'}". V2 deploys through its own Vercel project: docs/release/V2_RUNBOOK.md.`)
  process.exit(1)
}
