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
 */
import { serializeError } from './log';

export function webhookSink(url: string, fetchImpl: typeof fetch = fetch) {
  const u = new URL(url);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) {
    throw new Error('ERROR_WEBHOOK_URL must be https (http only to this machine)');
  }
  return (err: unknown, context: Record<string, unknown>): void => {
    const body = JSON.stringify({
      service: 'lcapix-v2',
      time: new Date().toISOString(),
      event: String(context.event ?? 'error'),
      context: Object.fromEntries(Object.entries(context).filter(([k, v]) => k !== 'event' && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'))),
      error: serializeError(err),
    });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3000);
    void fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: ac.signal })
      .catch((e) => console.warn(`[monitor] the error webhook did not take the report: ${e?.name ?? e}`))
      .finally(() => clearTimeout(timer));
  };
}
