// GET, POST /api/books/manifests: hazardous waste manifests (EPA Form
// 8700-22), each with its waste lines (containers, quantity in a Table II
// unit, up to six waste codes) and, when it is in the books, the hauler's
// bill for the shipment (V2 Phase 2g). A tracking number is entered once.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addManifest, listManifests, ManifestBody } from '@/lib/ledger/manifests';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const manifests = await withBooks(caller.userId, caller.org.org_id, (conn) => listManifests(conn, caller.org.org_id));
    return NextResponse.json({ success: true, manifests });
  } catch (error: any) {
    return booksError(error, 'read the manifests');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ManifestBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const manifest = await withBooks(caller.userId, caller.org.org_id, (conn) => addManifest(conn, caller.org.org_id, caller.userId, parsed.data));
    return NextResponse.json({ success: true, manifest }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the manifest');
  }
}
