/**
 * A recorded run (Stage Z): Chrome's own screencast frames (DevTools protocol), joined by the system ffmpeg at the end
 * (nothing downloaded), with a caption bar drawn in the page: what is happening on top, the numbers read from the app
 * below. A long wait (a pull, a build) is shortened in the video: its first 2 s and last 1 s are kept, and the caption
 * after it says how long it took, so the video never hides a wait it does not name.
 *
 *   const rec = await startRecording(context, OUT)   // before any page is opened
 *   await rec.say('top line', 'numbers', dwellMs, card)
 *   const { seconds, value } = await rec.wait(() => somethingSlow())
 *   await rec.stop(log)                               // writes stage-z.mp4, captions.vtt, captions.srt
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')

export async function startRecording(context, OUT, { width = 1440, height = 900, name = 'stage-z.mp4' } = {}) {
  await context.addInitScript(() => {
    const draw = () => {
      let saved = null
      try { saved = JSON.parse(sessionStorage.getItem('__cap') ?? 'null') } catch {}
      let box = document.getElementById('__cap')
      if (!saved) { if (box) box.remove(); return }
      if (!box) {
        box = document.createElement('div')
        box.id = '__cap'
        box.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);width:min(1180px,92vw);z-index:2147483647;background:rgba(18,32,24,.92);color:#fff;border-radius:12px;padding:14px 22px;font-family:Arial,Helvetica,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);pointer-events:none'
        document.documentElement.appendChild(box)
      }
      box.innerHTML = `<div style="font-size:22px;line-height:1.3;font-weight:600">${saved.top}</div>${saved.bottom ? `<div style="margin-top:6px;font-size:15px;line-height:1.35;color:#bfe3cd">${saved.bottom}</div>` : ''}`
      if (saved.card) { box.style.bottom = '38%'; box.style.padding = '30px 34px'; box.firstElementChild.style.fontSize = '30px' } else { box.style.bottom = '18px'; box.style.padding = '14px 22px' }
    }
    window.__cap = (top, bottom, card) => { sessionStorage.setItem('__cap', JSON.stringify({ top, bottom, card })); draw() }
    window.__capClear = () => { sessionStorage.removeItem('__cap'); document.getElementById('__cap')?.remove() }
    document.addEventListener('DOMContentLoaded', draw)
    setInterval(draw, 400)
  })
  const page = await context.newPage()
  const FRAMES = path.join(OUT, 'frames')
  fs.mkdirSync(FRAMES, { recursive: true })
  const frames = []
  const captions = []
  const waits = []
  const cdp = await context.newCDPSession(page)
  cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
    const file = path.join(FRAMES, `f${String(frames.length).padStart(6, '0')}.jpg`)
    fs.writeFileSync(file, Buffer.from(data, 'base64'))
    frames.push({ file, t: metadata.timestamp ?? Date.now() / 1000 })
    await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: width, maxHeight: height, everyNthFrame: 1 })

  return {
    page,
    async say(top, bottom = '', dwell = 6000, card = false) {
      captions.push({ wall: Date.now(), top, bottom })
      await page.evaluate(([a, b, c]) => window.__cap?.(a, b, c), [esc(top), esc(bottom), card]).catch(() => {})
      await page.waitForTimeout(dwell)
    },
    async clear() { await page.evaluate(() => window.__capClear?.()).catch(() => {}) },
    /** A wait shortened in the video (its middle cut); returns how long it really took. */
    async wait(fn) {
      const a = Date.now() / 1000
      const value = await fn()
      const b = Date.now() / 1000
      waits.push([a, b])
      return { seconds: b - a, value }
    },
    async stop(log) {
      await page.waitForTimeout(1500).catch(() => {})
      await cdp.send('Page.stopScreencast').catch(() => {})
      // The cut: inside each wait longer than 4 s, everything after its first 2 s and before its last 1 s.
      const cuts = waits.filter(([a, b]) => b - a > 4).map(([a, b]) => [a + 2, b - 1])
      const start = frames.length ? frames[0].t : Date.now() / 1000
      const vt = (t) => t - start - cuts.reduce((s, [c0, c1]) => s + Math.max(0, Math.min(t, c1) - c0), 0)
      const kept = frames.filter((f) => !cuts.some(([c0, c1]) => f.t > c0 && f.t < c1))
      if (kept.length) {
        const list = kept.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, (i + 1 < kept.length ? vt(kept[i + 1].t) : vt(f.t) + 2) - vt(f.t)).toFixed(4)}`).join('\n') + `\nfile '${kept[kept.length - 1].file}'\n`
        fs.writeFileSync(path.join(OUT, 'frames.txt'), list)
        const r = spawnSync('/opt/homebrew/bin/ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(OUT, 'frames.txt'), '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`, '-r', '25', '-c:v', 'libx264', '-crf', '24', '-preset', 'medium', '-movflags', '+faststart', path.join(OUT, name)], { stdio: 'inherit' })
        log.video = { frames: frames.length, kept: kept.length, realSeconds: frames[frames.length - 1].t - start, videoSeconds: vt(frames[frames.length - 1].t), cutSeconds: cuts.reduce((s, [c0, c1]) => s + (c1 - c0), 0), ffmpeg: r.status }
      }
      const caps = captions.map((c) => ({ ...c, t: Math.max(0, vt(c.wall / 1000)) }))
      const ts = (s) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60, r = ms % 1000; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(r).padStart(3, '0')}` }
      const end = (i) => (i + 1 < caps.length ? caps[i + 1].t : caps[i].t + 7)
      fs.writeFileSync(path.join(OUT, 'captions.vtt'), 'WEBVTT\n\n' + caps.map((c, i) => `${i + 1}\n${ts(c.t)} --> ${ts(end(i))}\n${c.top}${c.bottom ? `\n${c.bottom}` : ''}\n`).join('\n'))
      fs.writeFileSync(path.join(OUT, 'captions.srt'), caps.map((c, i) => `${i + 1}\n${ts(c.t).replace('.', ',')} --> ${ts(end(i)).replace('.', ',')}\n${c.top}${c.bottom ? `\n${c.bottom}` : ''}\n`).join('\n'))
      log.captions = caps.map((c) => ({ t: Number(c.t.toFixed(1)), top: c.top, bottom: c.bottom }))
      fs.rmSync(FRAMES, { recursive: true, force: true })
    },
  }
}
