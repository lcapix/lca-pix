/**
 * A recorded run (Stage Z): Chrome's own screencast frames (DevTools protocol), joined by the system ffmpeg at the end
 * (nothing downloaded), with a caption bar drawn in the page: what is happening on top, the numbers read from the app
 * below. A long wait (a pull, a build) is shortened in the video: its first 2 s and last 1 s are kept, and the caption
 * after it says how long it took, so the video never hides a wait it does not name.
 *
 *   const rec = await startRecording(context, OUT)   // before any page is opened
 *   await rec.say('top line', 'numbers', dwellMs, card)
 *   const { seconds, value } = await rec.wait(() => somethingSlow())
 *   const value = await rec.fast(() => aLongRunOfClicks(), 3)  // shown three times faster, nothing cut
 *   await rec.stop(log)                               // writes stage-z.mp4, captions.vtt, captions.srt
 *
 * With { band: true, voice: 'Samantha' } (the CC0015 video, her ask 2026-12-11): nothing is drawn on the page; the
 * captions go in a band under it (rendered by Chrome as pictures, stacked under the screen by ffmpeg), and each line
 * is spoken by the Mac's own voice (`say`). say(top, bottom, dwell, card, spoken) speaks `spoken` (or the top line),
 * and the scene lasts as long as its spoken line; spoken === null is a silent line (a build's step lines).
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')

const FFMPEG = '/opt/homebrew/bin/ffmpeg'
const FFPROBE = '/opt/homebrew/bin/ffprobe'
const BAND_H = 150

export async function startRecording(context, OUT, { width = 1440, height = 900, name = 'stage-z.mp4', band = false, voice = null, rate = 180 } = {}) {
  if (!band) await context.addInitScript(() => {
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
  const AUDIO = path.join(OUT, 'audio')
  if (voice) fs.mkdirSync(AUDIO, { recursive: true })
  const FRAMES = path.join(OUT, 'frames')
  fs.mkdirSync(FRAMES, { recursive: true })
  const frames = []
  const captions = []
  const waits = []
  const spans = []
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
    async say(top, bottom = '', dwell = 6000, card = false, spoken) {
      let audio = null, seconds = 0
      const line = spoken === undefined ? top : spoken
      if (band && voice && line && dwell > 0) {
        // The line is spoken before the scene starts, so the scene can last as long as it.
        audio = path.join(AUDIO, `a${String(captions.length).padStart(4, '0')}.aiff`)
        const v = spawnSync('/usr/bin/say', ['-v', voice, '-r', String(rate), '-o', audio, line])
        const d = v.status === 0 ? spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', audio], { encoding: 'utf8' }) : null
        seconds = Number(d?.stdout?.trim() ?? 0)
        if (!(seconds > 0)) audio = null
      }
      captions.push({ wall: Date.now(), top, bottom, card, audio, seconds, spoken: audio ? line : null })
      if (!band) await page.evaluate(([a, b, c]) => window.__cap?.(a, b, c), [esc(top), esc(bottom), card]).catch(() => {})
      await page.waitForTimeout(audio ? Math.round(seconds * 1000) + 700 : dwell)
    },
    async clear() {
      if (band) captions.push({ wall: Date.now(), top: '', bottom: '', card: false, audio: null, seconds: 0, spoken: null })
      else await page.evaluate(() => window.__capClear?.()).catch(() => {})
    },
    /** A wait shortened in the video (its middle cut); returns how long it really took. */
    async wait(fn) {
      const a = Date.now() / 1000
      const value = await fn()
      const b = Date.now() / 1000
      waits.push([a, b])
      return { seconds: b - a, value }
    },
    /** A stretch shown faster in the video (every frame kept, the clock run `factor` times quicker). */
    async fast(fn, factor = 3) {
      const a = Date.now() / 1000
      const value = await fn()
      spans.push([a, Date.now() / 1000, factor])
      return value
    },
    async stop(log) {
      await page.waitForTimeout(1500).catch(() => {})
      await cdp.send('Page.stopScreencast').catch(() => {})
      // The cut: inside each wait longer than 4 s, everything after its first 2 s and before its last 1 s.
      const cuts = waits.filter(([a, b]) => b - a > 4).map(([a, b]) => [a + 2, b - 1])
      const start = frames.length ? frames[0].t : Date.now() / 1000
      const vt = (t) => t - start - cuts.reduce((s, [c0, c1]) => s + Math.max(0, Math.min(t, c1) - c0), 0)
        - spans.reduce((s, [a, b, f]) => s + Math.max(0, Math.min(t, b) - a) * (1 - 1 / f), 0)
      const kept = frames.filter((f) => !cuts.some(([c0, c1]) => f.t > c0 && f.t < c1))
      // A still page sends no frames: the last one is held until the last spoken line has finished.
      const lastLine = captions.reduce((m, c) => Math.max(m, vt(c.wall / 1000) + (c.seconds ?? 0) + 1.2), 0)
      if (kept.length) {
        const tail = Math.max(2, lastLine - vt(kept[kept.length - 1].t))
        const list = kept.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, (i + 1 < kept.length ? vt(kept[i + 1].t) : vt(f.t) + tail) - vt(f.t)).toFixed(4)}`).join('\n') + `\nfile '${kept[kept.length - 1].file}'\n`
        fs.writeFileSync(path.join(OUT, 'frames.txt'), list)
        const screenOut = band ? path.join(OUT, 'screen.mp4') : path.join(OUT, name)
        const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(OUT, 'frames.txt'), '-vf', `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`, '-r', '25', '-c:v', 'libx264', '-crf', '24', '-preset', 'medium', '-movflags', '+faststart', screenOut], { stdio: 'inherit' })
        log.video = { frames: frames.length, kept: kept.length, realSeconds: frames[frames.length - 1].t - start, videoSeconds: vt(kept[kept.length - 1].t) + tail, cutSeconds: cuts.reduce((s, [c0, c1]) => s + (c1 - c0), 0), fast: spans.map(([a, b, f]) => ({ realSeconds: Number((b - a).toFixed(1)), factor: f })), ffmpeg: r.status }
      }
      const caps = captions.map((c) => ({ ...c, t: Math.max(0, vt(c.wall / 1000)) }))
      if (band && log.video) log.band = await joinBand({ page, OUT, name, width, caps, length: log.video.videoSeconds })
      const ts = (s) => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60, r = ms % 1000; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(r).padStart(3, '0')}` }
      const said = caps.filter((c) => c.top || c.bottom)
      caps.length = 0
      caps.push(...said)
      const end = (i) => (i + 1 < caps.length ? caps[i + 1].t : caps[i].t + 7)
      fs.writeFileSync(path.join(OUT, 'captions.vtt'), 'WEBVTT\n\n' + caps.map((c, i) => `${i + 1}\n${ts(c.t)} --> ${ts(end(i))}\n${c.top}${c.bottom ? `\n${c.bottom}` : ''}\n`).join('\n'))
      fs.writeFileSync(path.join(OUT, 'captions.srt'), caps.map((c, i) => `${i + 1}\n${ts(c.t).replace('.', ',')} --> ${ts(end(i)).replace('.', ',')}\n${c.top}${c.bottom ? `\n${c.bottom}` : ''}\n`).join('\n'))
      log.captions = caps.map((c) => ({ t: Number(c.t.toFixed(1)), top: c.top, bottom: c.bottom, spoken: c.spoken ?? undefined }))
      fs.rmSync(FRAMES, { recursive: true, force: true })
    },
  }
}

/**
 * The band under the page: each caption drawn by Chrome as a picture (the page's own fonts), shown from its time to
 * the next caption's; the spoken lines laid on at their times; both joined to the screen's video by ffmpeg.
 */
async function joinBand({ page, OUT, name, width, caps, length }) {
  const BAND = path.join(OUT, 'band')
  fs.mkdirSync(BAND, { recursive: true })
  const shot = await page.context().newPage()
  await shot.setViewportSize({ width, height: BAND_H + 40 })
  const pics = new Map()
  const picOf = async (c) => {
    const key = `${c.top}\u0000${c.bottom}\u0000${c.card ? 1 : 0}`
    if (pics.has(key)) return pics.get(key)
    const file = path.join(BAND, `b${String(pics.size).padStart(4, '0')}.png`)
    await shot.setContent(`<html><body style="margin:0"><div id="b" style="box-sizing:border-box;width:${width}px;height:${BAND_H}px;background:#12201a;color:#fff;font-family:Arial,Helvetica,sans-serif;padding:${c.card ? 30 : 24}px 48px;display:flex;flex-direction:column;justify-content:center;gap:8px">
      <div style="font-size:${c.card ? 30 : 24}px;line-height:1.25;font-weight:700">${esc(c.top)}</div>
      ${c.bottom ? `<div style="font-size:17px;line-height:1.35;color:#bfe3cd">${esc(c.bottom)}</div>` : ''}</div></body></html>`)
    await shot.locator('#b').screenshot({ path: file })
    pics.set(key, file)
    return file
  }
  const blank = await picOf({ top: '', bottom: '', card: false })
  const list = []
  let at = 0, pic = blank
  for (const c of caps) {
    if (c.t > at) list.push(`file '${pic}'\nduration ${(c.t - at).toFixed(4)}`)
    at = Math.max(at, c.t)
    pic = c.top || c.bottom ? await picOf(c) : blank
  }
  list.push(`file '${pic}'\nduration ${Math.max(0.04, length - at).toFixed(4)}`, `file '${pic}'`)
  fs.writeFileSync(path.join(OUT, 'band.txt'), list.join('\n') + '\n')
  await shot.close().catch(() => {})

  const spoken = caps.filter((c) => c.audio)
  const inputs = ['-i', path.join(OUT, 'screen.mp4'), '-f', 'concat', '-safe', '0', '-i', path.join(OUT, 'band.txt'), ...spoken.flatMap((c) => ['-i', c.audio])]
  const voices = spoken.map((c, i) => `[${i + 2}:a]aresample=44100,adelay=${Math.round(c.t * 1000)}:all=1[a${i}]`)
  const graph = [`[1:v]scale=${width}:${BAND_H},fps=25,format=yuv420p[b]`, '[0:v][b]vstack=inputs=2[v]', ...voices,
    ...(spoken.length ? [`${spoken.map((_, i) => `[a${i}]`).join('')}amix=inputs=${spoken.length}:normalize=0:duration=longest[a]`] : [])].join(';')
  const r = spawnSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex', graph, '-map', '[v]', ...(spoken.length ? ['-map', '[a]', '-c:a', 'aac', '-b:a', '128k'] : []),
    '-c:v', 'libx264', '-crf', '24', '-preset', 'medium', '-movflags', '+faststart', path.join(OUT, name)], { stdio: 'inherit' })
  // A line that overlaps the next is a scene cut short: it is listed, never hidden.
  const overlaps = spoken.filter((c, i) => i + 1 < spoken.length && c.t + c.seconds > spoken[i + 1].t + 0.05).map((c) => c.spoken)
  if (r.status === 0) fs.rmSync(path.join(OUT, 'screen.mp4'), { force: true })
  return { pictures: pics.size, spoken: spoken.length, seconds: Number(spoken.reduce((a, c) => a + c.seconds, 0).toFixed(1)), overlaps, ffmpeg: r.status }
}
