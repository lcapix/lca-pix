/**
 * Calls to a partner's system (R10). A partner's address is typed by a person here, and partly by the partner, so it is
 * never trusted to be on the internet: https only, the name is looked up and every address it gives must be public, and
 * the call goes to the address that was checked (a second lookup could answer differently). No redirect is followed,
 * and time and size are capped.
 *
 * LCAPIX_PACT_LOCAL_PORTS (development and tests only, refused in production) lets a call reach this same machine on
 * the ports it lists, so the conformance tests can run without any public address.
 */
import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'

export class OutboundError extends Error {
  constructor(message: string) { super(message); this.name = 'OutboundError' }
}

const NOT_PUBLIC = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) NOT_PUBLIC.addSubnet(net, bits, 'ipv4')
const PUBLIC6 = new BlockList()
PUBLIC6.addSubnet('2000::', 3, 'ipv6')
// Inside 2000::/3 but not a host of its own: documentation, 6to4 and Teredo, which carry an IPv4 address inside.
const NOT_PUBLIC6 = new BlockList()
for (const [net, bits] of [['2001:db8::', 32], ['2002::', 16], ['2001::', 23], ['3fff::', 20]] as const) NOT_PUBLIC6.addSubnet(net, bits, 'ipv6')

/** An address on the public internet. */
export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip)
  if (v === 4) return !NOT_PUBLIC.check(ip, 'ipv4')
  return v === 6 && PUBLIC6.check(ip, 'ipv6') && !NOT_PUBLIC6.check(ip, 'ipv6')
}

const localPorts = (): string[] =>
  process.env.NODE_ENV === 'production' ? [] : (process.env.LCAPIX_PACT_LOCAL_PORTS ?? '').split(',').map((p) => p.trim()).filter((p) => /^\d{2,5}$/.test(p))

/** The address as it will be called, or why it cannot be. Nothing is looked up yet. */
export function partnerUrl(raw: unknown): URL {
  let u: URL
  try { u = new URL(String(raw ?? '').trim()) } catch { throw new OutboundError('The address is not a web address. It starts with https.') }
  if (u.username || u.password) throw new OutboundError('Leave the user name and password out of the address.')
  if (u.hash || u.search) throw new OutboundError('Give the address without a question mark or a hash sign.')
  if (u.hostname === 'localhost' && localPorts().includes(u.port)) return u
  if (u.protocol !== 'https:') throw new OutboundError('The address must start with https.')
  if (u.port && u.port !== '443' && u.port !== '8443') throw new OutboundError('The address uses a port that is not allowed.')
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) ? !isPublicAddress(host) : !/\.[a-z][a-z0-9-]*$/i.test(host) || /\.(local|localhost|internal|lan|home|corp|arpa)$/i.test(host)) throw new OutboundError('The address is not on the public internet.')
  return u
}

export interface OutboundAnswer { status: number; json: any }

/** One call. `path` is added to the partner's own address; the answer is read as JSON, or null when it is not. */
export async function callPartner(base: string, path: string, o: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string; timeoutMs?: number; maxBytes?: number } = {}): Promise<OutboundAnswer> {
  const at = partnerUrl(base)
  const u = new URL(`${at.origin}${at.pathname.replace(/\/+$/, '')}${path}`)
  if (u.origin !== at.origin) throw new OutboundError('The address changed on the way.')
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const local = u.hostname === 'localhost' && localPorts().includes(u.port)
  let found: Array<{ address: string; family: number }>
  try { found = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }) } catch { throw new OutboundError('The partner\'s address could not be found.') }
  if (!found.length || (!local && !found.every((a) => isPublicAddress(a.address)))) throw new OutboundError('The address is not on the public internet.')
  const pinned = found.find((a) => a.family === 4) ?? found[0]
  const max = o.maxBytes ?? 5 * 1024 * 1024, timeout = o.timeoutMs ?? 10_000
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      method: o.method ?? 'GET', headers: { accept: 'application/json', 'user-agent': 'pact-client', ...o.headers, ...(o.body != null ? { 'content-length': String(Buffer.byteLength(o.body)) } : {}) }, agent: false,
      lookup: ((_h: string, opts: any, cb: any) => (opts?.all ? cb(null, [pinned]) : cb(null, pinned.address, pinned.family))) as any,
    }, (res) => {
      const parts: Buffer[] = []
      let size = 0
      res.on('data', (d: Buffer) => { size += d.length; if (size > max) { req.destroy(new OutboundError('The partner\'s answer is too large.')) } else parts.push(d) })
      res.on('end', () => {
        clearTimeout(clock)
        const text = Buffer.concat(parts).toString('utf8')
        let json: any = null
        try { json = text ? JSON.parse(text) : null } catch { json = null }
        resolve({ status: res.statusCode ?? 0, json })
      })
      res.on('error', reject)
    })
    // The whole call, not only its silences: a slow drip ends too.
    const clock = setTimeout(() => req.destroy(new OutboundError('The partner\'s system did not answer in time.')), timeout)
    req.on('error', (e) => { clearTimeout(clock); reject(e instanceof OutboundError ? e : new OutboundError('The partner\'s system could not be reached.')) })
    req.end(o.body)
  })
}
