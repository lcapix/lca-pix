/**
 * Error monitoring switched on with one setting (V2 Phase 8): ERROR_WEBHOOK_URL,
 * an https endpoint that takes a JSON POST (an incoming webhook of the team's
 * chat, or a monitoring service's HTTP intake). Each report is the event, the
 * route and the error's name, message and first frames, as the structured
 * log already writes them (emails masked, never SQL text, never a request
 * body). Sent in the background with a 3 s limit: a slow or failing monitor
 * never slows or fails a request, and is itself only logged.
 *
 * Unset, nothing is sent and errors stay in the logs, marked "alert": true.
 *
 * R6.12: each report also carries one plain line as `text` (what a Slack incoming webhook posts) and `content` (what a
 * Discord one posts), so a team chat's own free webhook works with no service in between. And it is throttled: the
 * same error (event, name and message) is sent once every 5 minutes, and at most 30 reports a minute in all; what was
 * held back is counted on the next report that goes (`held_back`), so a loop of failures is one message, not thousands.
 */
import { redact, serializeError } from './log';

export const SAME_ERROR_MS = 5 * 60 * 1000
export const PER_MINUTE = 30

export function webhookSink(url: string, fetchImpl: typeof fetch = fetch, now: () => number = Date.now) {
  const u = new URL(url);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) {
    throw new Error('ERROR_WEBHOOK_URL must be https (http only to this machine)');
  }
  const lastSent = new Map<string, number>();
  let minuteStart = 0;
  let inMinute = 0;
  let heldBack = 0;
  return (err: unknown, context: Record<string, unknown>): void => {
    const event = String(context.event ?? 'error');
    const error = serializeError(err);
    const t = now();
    const key = `${event}\u0000${error.name}\u0000${error.message}`;
    const last = lastSent.get(key);
    if (t - minuteStart >= 60_000) {
      minuteStart = t;
      inMinute = 0;
    }
    if ((last !== undefined && t - last < SAME_ERROR_MS) || inMinute >= PER_MINUTE) {
      heldBack += 1;
      return;
    }
    lastSent.set(key, t);
    if (lastSent.size > 500) for (const [k, at] of lastSent) if (t - at >= SAME_ERROR_MS) lastSent.delete(k);
    inMinute += 1;
    const held = heldBack;
    heldBack = 0;
    const where = redact([context.method, context.route ?? context.path].filter((v) => typeof v === 'string').join(' '));
    const line = `LCAPIX error (${event})${where ? ` ${where}` : ''}: ${error.name}: ${error.message}`.slice(0, 500)
      + (held ? ` (${held} more held back since the last report)` : '');
    const body = JSON.stringify({
      text: line,
      content: line,
      service: 'lcapix-v2',
      time: new Date(t).toISOString(),
      event,
      context: Object.fromEntries(Object.entries(context).filter(([k, v]) => k !== 'event' && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'))),
      error,
      ...(held ? { held_back: held } : {}),
    });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3000);
    void fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: ac.signal })
      .catch((e) => console.warn(`[monitor] the error webhook did not take the report: ${e?.name ?? e}`))
      .finally(() => clearTimeout(timer));
  };
}
