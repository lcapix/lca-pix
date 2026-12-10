/**
 * Next.js instrumentation (runs once per server instance, and on every
 * uncaught request error). Server logs are structured in production; see
 * lib/observability/. Edge has no console patch to make, and no route here
 * runs on it.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  // Error monitoring is on once ERROR_WEBHOOK_URL is set (lib/observability/webhook.ts).
  if (process.env.ERROR_WEBHOOK_URL) {
    const [{ setErrorSink }, { webhookSink }] = await Promise.all([import('./lib/observability/report'), import('./lib/observability/webhook')]);
    setErrorSink(webhookSink(process.env.ERROR_WEBHOOK_URL));
  }
  if (process.env.NODE_ENV !== 'production' && process.env.LOG_FORMAT !== 'json') return;
  const { installJsonConsole } = await import('./lib/observability/console-json');
  installJsonConsole();
  if (process.env.NODE_ENV !== 'production') return;
  const [{ reportError }, { log }, { checkAppRole }, { scheduleRetention }] = await Promise.all([
    import('./lib/observability/report'), import('./lib/observability/log'), import('./lib/ops/app-role'), import('./lib/ops/retention'),
  ]);
  // R6.12, gap 2: a production server whose database connection skips row-level security says so at once (and its
  // health check answers 503 until it connects as lcapix_app).
  checkAppRole().then((role) => {
    if (!role.binds) reportError(new Error('the database connection skips row-level security: connect as lcapix_app'), { event: 'db.role_skips_rls' });
  }, (err) => reportError(err, { event: 'db.role_check_failed' }));
  // R6.12: the day's retention pass (lib/ops/retention.ts), on one server at a time.
  scheduleRetention((run) => { if (run.ran) log('info', 'retention', { deleted: run.deleted }) }, (err) => reportError(err, { event: 'retention.failed' }));
}

export async function onRequestError(
  err: unknown,
  request: { path: string; method: string },
  context: { routePath: string; routeType: string },
): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportError } = await import('./lib/observability/report');
  // The path without its query: a callback's query can carry one-time codes.
  reportError(err, { event: 'uncaught', method: request.method, path: request.path.split('?')[0], route: context.routePath, kind: context.routeType });
}
