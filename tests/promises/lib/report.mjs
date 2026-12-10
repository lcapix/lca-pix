// What a run writes (doc 17 §6): one line per thing checked, with the figure the screen showed, the figure the hand
// work gives and the result; screenshots beside it; summary.md for Shreya to read. A check that cannot run yet because
// its feature is not built is recorded as "waits", never as a pass.
import fs from 'node:fs'
import path from 'node:path'

export function makeReport(outDir, meta) {
  fs.mkdirSync(path.join(outDir, 'screens'), { recursive: true })
  const rows = []
  const steps = []
  let current = 'setup'
  const r = {
    outDir,
    meta,
    /** Which promise the following lines belong to. */
    section(name) { current = name; console.log(`\n== ${name}`) },
    log(s) { steps.push({ at: current, s }); console.log('  step:', s) },
    /** pass: boolean. o: { screen, hand, detail }. */
    check(name, pass, o = {}) {
      rows.push({ check: current, name, result: pass ? 'pass' : 'FAIL', ...o })
      console.log(`  ${pass ? 'pass' : 'FAIL'} ${name}${o.screen != null ? ` | screen ${o.screen}` : ''}${o.hand != null ? ` | hand ${o.hand}` : ''}${o.detail ? ` | ${String(o.detail).slice(0, 240)}` : ''}`)
      return pass
    },
    /** A part of a check whose feature is not built yet: recorded, never counted as a pass. */
    waits(name, onItem) {
      rows.push({ check: current, name, result: 'waits', detail: `waits on ${onItem}` })
      console.log(`  waits ${name} (on ${onItem})`)
    },
    async shot(page, name) {
      const file = path.join('screens', `${String(rows.length).padStart(3, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`)
      await page.screenshot({ path: path.join(outDir, file), fullPage: true }).catch(() => {})
      return file
    },
    rows,
    finish(extra = {}) {
      const by = {}
      for (const x of rows) { by[x.check] ??= { pass: 0, FAIL: 0, waits: 0 }; by[x.check][x.result]++ }
      const verdict = Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.FAIL ? 'red' : v.waits && !v.pass ? 'waits' : v.waits ? 'green, part waits' : 'green']))
      const out = { ...meta, finished: new Date().toISOString(), verdict, counts: by, rows, steps, ...extra }
      fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(out, null, 2))
      const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
      const md = [
        `# Promise checks: ${meta.label ?? ''}`,
        '',
        `Run ${meta.started} on ${meta.base} (${meta.tree ?? 'tree not named'}), set up ${meta.setup}.`,
        '',
        '| Check | Verdict | pass | FAIL | waits |',
        '|---|---|---|---|---|',
        ...Object.entries(by).map(([k, v]) => `| ${k} | ${verdict[k]} | ${v.pass} | ${v.FAIL} | ${v.waits} |`),
        '',
        '| Check | What | Result | Screen | Hand | Detail |',
        '|---|---|---|---|---|---|',
        ...rows.map((x) => `| ${esc(x.check)} | ${esc(x.name)} | ${x.result} | ${esc(x.screen)} | ${esc(x.hand)} | ${esc(x.detail).slice(0, 300)} |`),
        '',
      ].join('\n')
      fs.writeFileSync(path.join(outDir, 'summary.md'), md)
      return out
    },
  }
  return r
}
