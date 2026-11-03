/**
 * Loading the baseline into an empty database (DEPLOY_RUNBOOK.md part A.1),
 * the first step on a new Neon project. Against a local throwaway database:
 * baseline.mjs loads it, refuses a second time, migrate.mjs applies every
 * migration, the deploy gate (check-migrations.mjs --force) passes, and the
 * schema is the suite's own (a fresh.mjs build), column for column.
 */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import { connect, ROOT, testDb, rows } from './support/db'

const name = `lcapix_t_baseline_${Date.now().toString(36)}`
const db = testDb()
const admin = () => new pg.Client({ host: db.host, port: Number(db.port), user: db.user, password: db.password || undefined, database: 'postgres' })
const env = { ...process.env, DATABASE_URL: '', DATABASE_HOST: db.host, DATABASE_PORT: String(db.port), DATABASE_USER: db.user, DATABASE_PASSWORD: db.password ?? '', DATABASE_NAME: name }
const run = (script: string, args: string[] = []) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'db', script), ...args], { env, encoding: 'utf8' })

const COLUMNS = `SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2`

beforeAll(async () => {
  const c = admin()
  await c.connect()
  await c.query(`CREATE DATABASE "${name}"`)
  await c.end()
})

afterAll(async () => {
  const c = admin()
  await c.connect()
  await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
  await c.end()
})

describe('baseline.mjs on an empty database', () => {
  it('loads once, refuses a second time, then migrate and the deploy gate pass, and the schema is a fresh build', () => {
    const first = run('baseline.mjs')
    expect(first.status, first.stderr).toBe(0)
    expect(first.stdout).toMatch(/applied {3}000-schema\.sql/)
    const again = run('baseline.mjs')
    expect(again.status).toBe(1)
    expect(again.stderr).toMatch(/already has \d+ table/)
    const migrate = run('migrate.mjs')
    expect(migrate.status, migrate.stderr).toBe(0)
    const gate = run('check-migrations.mjs', ['--force'])
    expect(gate.status, `${gate.stdout}${gate.stderr}`).toBe(0)
  })

  it('has the same tables and columns as the suite database fresh.mjs built', async () => {
    const mine = await connect(name)
    const suite = await connect()
    try {
      expect(await rows(mine, COLUMNS)).toEqual(await rows(suite, COLUMNS))
    } finally {
      await mine.end()
      await suite.end()
    }
  })

  it('refuses a remote host without --allow-remote', () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'db', 'baseline.mjs')], { env: { ...env, DATABASE_HOST: 'db.example.invalid' }, encoding: 'utf8' })
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/non-local host db\.example\.invalid/)
  })
})
