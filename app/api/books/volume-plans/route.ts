// GET, POST /api/books/volume-plans: how busy each month will be against last
// year's same month (1 is as busy), for a cost centre or the plant, with its
// source; the forecast scales volume-driven costs by it (V2 Phase 6).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addVolume, listVolumes, VolumeBody } from '@/lib/forecast/plans';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const plans = await withBooks(caller.userId, caller.org.org_id, (conn) => listVolumes(conn, caller.org.org_id));
    return NextResponse.json({ success: true, plans });
  } catch (error: any) {
    return booksError(error, 'read the volume plans');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(VolumeBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const plans = await withBooks(caller.userId, orgId, async (conn) => {
      await addVolume(conn, orgId, caller.userId, parsed.data);
      return listVolumes(conn, orgId);
    });
    return NextResponse.json({ success: true, plans }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the volume plan');
  }
}
