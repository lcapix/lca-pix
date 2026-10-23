// POST /api/orgs/current { org_id }: act for another organisation the person
// belongs to (V2 Phase 2a). One they do not belong to answers 404, the same as
// one that does not exist.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAuth } from '@/lib/auth';
import { isAuthError } from '@/lib/route-guard';
import { internalError, readJson } from '@/lib/http';
import { currentOrg, switchOrg } from '@/lib/org';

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
