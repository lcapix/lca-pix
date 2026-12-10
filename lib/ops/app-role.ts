/**
 * Whether row-level security binds this server's database connection (doc 15 R6.12, gap 2). It binds only for a role
 * that is neither a superuser nor BYPASSRLS: lcapix_app (db/pg/roles/app-role.sql). Connected as the owner, every
 * company's policy is skipped and only the queries' own org_id stands between companies. Production must connect as
 * lcapix_app: /api/health answers 503 otherwise, and the server reports it once at start (instrumentation.ts).
 * Says only yes or no; the role's name is not shown.
 */
import { queryOne } from '@/lib/db-helpers'

export interface AppRole {
  binds: boolean
}

export async function checkAppRole(): Promise<AppRole> {
  const r = await queryOne<{ su: boolean | number; bypass: boolean | number }>(
    `SELECT r.rolsuper AS su, r.rolbypassrls AS bypass FROM pg_roles r WHERE r.rolname = current_user`,
  )
  return { binds: !!r && !Boolean(Number(r.su)) && !Boolean(Number(r.bypass)) }
}
