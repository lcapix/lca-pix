// POST /api/orgs/current { org_id }: act for another organisation the person
// belongs to (V2 Phase 2a). One they do not belong to answers 404, the same as
// one that does not exist.
// DELETE /api/orgs/current { confirm_name, acknowledge_retention: true, password }:
// delete the current organisation and everything it holds (V2 Phase 8), for
// its owner, who types its name back, says they have kept what the law asks
// them to keep (records are the plant's to retain: export them first,
// POST /api/orgs/current/export), and types their password again (R6.10, gap
// 4; lib/auth/confirm.ts). What was deleted is kept as counts only.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth';
import { isAuthError } from '@/lib/route-guard';
import { internalError, readJson } from '@/lib/http';
import { currentOrg, ensureOrg, switchOrg, withOrg } from '@/lib/org';
import { deleteOrg } from '@/lib/org-data';
import { recordAudit } from '@/lib/audit';
import { confirmIdentity } from '@/lib/auth/confirm';
import { secondFactorRefusal } from '@/lib/auth/second-factor';

const Body = z.object({ org_id: z.number().int().positive() }).strict();

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = Body.safeParse(json.body);
    if (!parsed.success) return NextResponse.json({ error: 'org_id: an organisation id' }, { status: 400 });
    if (!(await switchOrg(userId, parsed.data.org_id))) {
      return NextResponse.json({ error: 'Organisation not found' }, { status: 404 });
    }
    return NextResponse.json({ success: true, current: await currentOrg(userId) });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('orgs current', 'Could not change the organisation', error);
  }
}

const DeleteBody = z.object({
  confirm_name: z.string().min(1).max(200),
  acknowledge_retention: z.literal(true),
  password: z.string().max(1024).optional(),
}).strict();

export async function DELETE(request: NextRequest) {
  try {
    const userId = await requireAuth(request);
    const org = await ensureOrg(userId);
    if (org.org_role !== 'owner') return NextResponse.json({ error: "Only the organisation's owner deletes it" }, { status: 403 });
    const needed = await secondFactorRefusal(userId, org); // R6.11, S-D3
    if (needed) return needed;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = DeleteBody.safeParse(json.body);
    if (!parsed.success) {
      // In words a person reads: the fields' own names (confirm_name, acknowledge_retention) are the app's, never shown.
      return NextResponse.json({ error: 'Not deleted: type the organisation\'s name, and tick that the records the law asks you to keep are kept elsewhere.' }, { status: 400 });
    }
    if (parsed.data.confirm_name.trim() !== org.org_name) return NextResponse.json({ error: 'Not deleted: that is not this organisation\'s name. Type it exactly as it is.' }, { status: 400 });
    const unconfirmed = await confirmIdentity(request, userId, parsed.data.password, 'delete_company');
    if (unconfirmed) return unconfirmed;
    const gone = await withOrg(org.org_id, (conn) => deleteOrg(conn as any, org.org_id, userId));
    await recordAudit({ userId, action: 'delete', table: 'organizations', recordId: org.org_id, before: { org_name: org.org_name }, request });
    return NextResponse.json({ success: true, deleted: gone });
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('orgs current', 'Could not delete the organisation', error);
  }
}
