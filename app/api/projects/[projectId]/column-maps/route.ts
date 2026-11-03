import { NextRequest, NextResponse } from 'next/server';
import { queryOne } from '@/lib/db-helpers';
import { requireAuth } from '@/lib/auth';
import { readJson } from '@/lib/http';
import { isAuthError, projectAccessDenied } from '@/lib/route-guard';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withOrg } from '@/lib/org';
import { ColumnMapBody, ForgetMapBody, forgetMap, saveMap } from '@/lib/ingest/column-maps';

// PUT    /api/projects/[projectId]/column-maps   save the column roles for a header row
// DELETE /api/projects/[projectId]/column-maps   forget the map for a header row
// A map belongs to the project's organisation (migrate-229): the study import
// reads the next file with the same header row with it. An editor of the
// project saves or forgets one; the review screen saves it on Apply when
// "Remember" is ticked.

const NOT_FOUND = { notFound: 'Project not found' };

function routeError(error: any, what: string) {
  if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  console.error(`Column map ${what} error:`, error);
  return NextResponse.json({ error: `Failed to ${what} the column map` }, { status: 500 });
}

/** The organisation of a project the caller may edit, or the response to return. */
async function editorOrg(request: NextRequest, params: Promise<{ projectId: string }>) {
  const userId = await requireAuth(request);
  const projectId = parseId((await params).projectId);
  const denied = await projectAccessDenied(userId, projectId, 'editor', NOT_FOUND);
  if (denied) return { response: denied };
  const row = await queryOne<any>(`SELECT org_id FROM project WHERE project_id = ?`, [projectId]);
  if (!row) return { response: NextResponse.json({ error: 'Project not found' }, { status: 404 }) };
  return { userId, orgId: Number(row.org_id) };
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const who = await editorOrg(request, params);
    if ('response' in who) return who.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ColumnMapBody, json.body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const saved = await withOrg(who.orgId, (conn) => saveMap(conn, who.orgId, who.userId, parsed.data));
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
    return NextResponse.json({ success: true, map_id: saved.map_id, roles: saved.roles });
  } catch (error: any) {
    return routeError(error, 'save');
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    const who = await editorOrg(request, params);
    if ('response' in who) return who.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ForgetMapBody, json.body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const forgotten = await withOrg(who.orgId, (conn) => forgetMap(conn, who.orgId, parsed.data.connector, parsed.data.headers));
    return NextResponse.json({ success: true, forgotten });
  } catch (error: any) {
    return routeError(error, 'forget');
  }
}
