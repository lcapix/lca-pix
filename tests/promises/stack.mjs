#!/usr/bin/env node
// The promise checks' own stack (doc 17 §6): a throwaway database, this tree built, a server on a free port from 3310
// to 3319, the checks run against it, then the server stopped by its own process id and the database dropped. Never
// port 3300 (another session's), never a database that is not lcapix_t_*, never the local services on 8765 (they are
// shared and stay up).
//
//   node tests/promises/stack.mjs --env .env.tests.local -- --checks floor,P1 --setup routes
//   node tests/promises/stack.mjs --env .env.tests.local --keep -- --checks P3      leave the database (named at the end)
//   node tests/promises/stack.mjs --env .env.tests.local --no-build -- --checks P2  reuse the .next build already here
//   node tests/promises/stack.mjs --env .env.tests.local --app ../other-tree -- --checks floor   build, migrate and serve
//       another checkout (a sibling session's branch, or a scratch copy with a forced red), the checks run from here
//
// The env file is a gitignored .env*.local holding the database connection, LCAPIX_SECRET_KEYS (a test key, for the
// second factor) and MAIL_OUTBOX_DIR (the local outbox the sign-up's link is read from). Its DATABASE_NAME is replaced.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const argv = process.argv.slice(2)
const cut = argv.indexOf('--')
const own = cut < 0 ? argv : argv.slice(0, cut)
const pass = cut < 0 ? [] : argv.slice(cut + 1)
const flag = (k) => own.includes(`--${k}`)
const arg = (k, d) => { const i = own.indexOf(`--${k}`); return i >= 0 ? own[i + 1] : d }

const APP = path.resolve(ROOT, arg('app', '.'))
if (!fs.existsSync(path.join(APP, 'node_modules', '.bin', 'next'))) throw new Error(`${APP} has no node_modules/.bin/next (link node_modules first)`)
const envFile = path.resolve(ROOT, arg('env', '.env.tests.local'))
if (!/\.env[^/]*\.local$/.test(path.basename(envFile))) throw new Error('--env must be a gitignored .env*.local file')
const env = { ...process.env }
for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2]
}
delete env.DATABASE_URL
env.NODE_OPTIONS = '--no-experimental-webstorage'
if (!env.ANSWERS_CORPUS_DIR) throw new Error('ANSWERS_CORPUS_DIR is not set (the env file or the shell): the plant\'s files are read from it')
if (!env.LCA_ROOT) throw new Error('LCA_ROOT is not set (the env file or the shell): the hand scripts are under it, in research/v2/redesign/answer-sets')
if (!env.MAIL_OUTBOX_DIR) throw new Error('the env file names no MAIL_OUTBOX_DIR: the sign-up link cannot be read')
if (!env.LCAPIX_SECRET_KEYS) throw new Error('the env file holds no LCAPIX_SECRET_KEYS: the second factor cannot be set up')

const free = (port) => new Promise((ok) => { const s = net.createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true))).listen(port, '127.0.0.1') })
let port = null
for (let p = 3310; p <= 3319; p++) if (await free(p)) { port = p; break }
if (!port) throw new Error('no free port from 3310 to 3319')

const node = process.execPath
const run = (args, o = {}) => spawnSync(node, args, { cwd: APP, env, encoding: 'utf8', ...o })
const made = run(['scripts/db/fresh.mjs', `--name=lcapix_t_promises_${Date.now().toString(36)}`])
if (made.status !== 0) throw new Error(`no throwaway database: ${made.stderr.slice(-600)}`)
const db = made.stdout.trim()
if (!/^lcapix_t_/.test(db)) throw new Error(`not a throwaway database: ${db}`)
env.DATABASE_NAME = db
env.NEXT_PUBLIC_APP_URL = `http://localhost:${port}`
console.error(`database ${db}; port ${port}; app ${APP}`)

let server = null
let code = 1
try {
  if (!flag('no-build')) {
    const b = spawnSync(path.join(APP, 'node_modules', '.bin', 'next'), ['build'], { cwd: APP, env, stdio: 'inherit' })
    if (b.status !== 0) throw new Error('next build failed: a page that does not build is red before any check runs')
  }
  fs.mkdirSync(path.join(HERE, 'out'), { recursive: true })
  server = spawn(path.join(APP, 'node_modules', '.bin', 'next'), ['start', '-p', String(port)], { cwd: APP, env, stdio: ['ignore', fs.openSync(path.join(HERE, 'out', `server-${port}.log`), 'w'), 'inherit'] })
  const base = `http://localhost:${port}`
  for (let i = 0; i < 120; i++) {
    const ok = await fetch(`${base}/auth/login`).then((r) => r.status === 200).catch(() => false)
    if (ok) break
    if (i === 119) throw new Error(`the server on ${port} did not answer`)
    await new Promise((r) => setTimeout(r, 1000))
  }
  let tree = ''
  try { tree = spawnSync('git', ['-C', APP, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout.trim() + (APP === ROOT ? '' : ` in ${path.basename(APP)}`) } catch {}
  const c = spawnSync(node, [path.join(HERE, 'run.mjs'), '--tree', tree || path.basename(APP), ...pass], { cwd: ROOT, env: { ...env, PROMISES_BASE: base }, stdio: 'inherit' })
  code = c.status ?? 1
} finally {
  if (server && server.exitCode == null) server.kill('SIGTERM')
  if (flag('keep')) console.error(`kept ${db}`)
  else {
    const d = run(['scripts/db/fresh.mjs', '--drop', db])
    console.error(d.status === 0 ? `dropped ${db}` : `could not drop ${db}: ${d.stderr.slice(-300)}`)
  }
}
process.exit(code)
