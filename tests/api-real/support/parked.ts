/**
 * R6.1 (doc 15): the books routes no screen calls are kept on branch v2-parked, not served. The flows' builders still
 * need what those routes wrote (set-up books, rate cards, stock, allocation rules, capacity, a should-cost sheet,
 * ITAC's recommendations, a purchase order, an obligation, a plant's own chart, a bank statement), because the routes
 * that stay read it. This writes it the way each parked route did: the caller resolved from the token by the same
 * check (booksCaller, with that route's roles), the body read by the same schema, and the same library call inside
 * withBooks, answering the route's own JSON. The flows' observers (the trial balance netting to zero, the balance
 * sheet tying, a year closed before a kept route is checked against it) read and write the same way. Nothing here is
 * served, and nothing here is tested as a route: a test of a parked route's own answer (its status, its refusals, its
 * roles) went to v2-parked with it, and the library under it keeps its tests in tests/db and tests/lib.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { booksCaller } from '@/lib/ledger/http';
import { parseBody, ReverseBody } from '@/lib/ledger/requests';
import { booksStatus, listEntries, reverseEntry, trialBalance, withBooks } from '@/lib/ledger/books';
import { balanceSheet } from '@/lib/ledger/reports';
import { closeYear, previewYearClose, reopenYear } from '@/lib/ledger/year-close';
import { importOpening, OpeningBody, openingOf } from '@/lib/ledger/opening';
import { setUpBooks } from '@/lib/ledger/setup';
import { addPlantAccounts, listPlantAccounts, PlantAccountsBody } from '@/lib/ledger/sites';
import { importStatement, parseOfx } from '@/lib/ledger/statements';
import { addRateCard, listRateCards, RateCardBody } from '@/lib/costing/rate-cards';
import { addItem, addLocation, ItemBody, listItems, listLocations, LocationBody, MoveBody, ReceiptBody, receiveStock, recordMove } from '@/lib/costing/inventory';
import { addCapacity, addRule, CapacityBody, listCapacity, listRules, RuleBody } from '@/lib/costing/runs';
import { makeSheet, SheetBody } from '@/lib/costing/should-cost-sheets';
import { addPurchaseOrder, ItacLoadBody, listPurchaseOrders, loadItac, PoBody } from '@/lib/projects/initiatives';
import { addObligation, listObligations, ObligationBody } from '@/lib/projects/obligations';

type Conn = Parameters<Parameters<typeof withBooks>[2]>[0];
type Caller = { userId: number; orgId: number; role: string };

async function caller(token: string | undefined, roles?: Parameters<typeof booksCaller>[1]): Promise<Caller> {
  const request = new NextRequest('http://localhost/api/books', { headers: { authorization: `Bearer ${token ?? ''}` } });
  const c = await booksCaller(request, roles);
  if ('response' in c) throw new Error(`parked call refused (${c.response.status}): ${JSON.stringify(await c.response.json())}`);
  return { userId: c.userId, orgId: c.org.org_id, role: String(c.org.org_role) };
}

function body<T>(schema: Parameters<typeof parseBody<T>>[0], json: unknown, url: string): T {
  const parsed = parseBody(schema, json);
  if (!parsed.ok) throw new Error(`parked write ${url}: ${parsed.error}`);
  return parsed.data;
}

const books = <T>(c: Caller, fn: (conn: Conn) => Promise<T>, opts?: Parameters<typeof withBooks>[3]) => withBooks(c.userId, c.orgId, fn, opts);

// The two year-close routes' own bodies (app/api/books/year-close{,/reopen}/route.ts on v2-parked).
const YearBody = z.object({ fiscal_year: z.number().int().min(1990).max(2100) }).strict();
const ReopenBody = z.object({ fiscal_year: z.number().int().min(1990).max(2100), reason: z.string().trim().min(1).max(500) }).strict();

/** The parked POST routes the builders use, each as its handler wrote and answered (without `success`). */
const WRITES: Record<string, (token: string | undefined, json: any, url: string) => Promise<any>> = {
  '/api/books': async (token) => {
    const c = await caller(token, ['owner', 'admin']);
    return books(c, (conn) => setUpBooks(conn, c.orgId));
  },
  '/api/books/plant-accounts': async (token, json, url) => {
    const c = await caller(token);
    const data = body(PlantAccountsBody, json, url);
    return books(c, async (conn) => ({ added: await addPlantAccounts(conn, c.orgId, data), plant_accounts: await listPlantAccounts(conn, c.orgId) }));
  },
  '/api/books/rate-cards': async (token, json, url) => {
    const c = await caller(token);
    const data = body(RateCardBody, json, url);
    return { rate_card: await books(c, async (conn) => (await listRateCards(conn, c.orgId, await addRateCard(conn, c.orgId, data)))[0]) };
  },
  '/api/books/stock-locations': async (token, json, url) => {
    const c = await caller(token);
    const data = body(LocationBody, json, url);
    return { locations: await books(c, async (conn) => { await addLocation(conn, c.orgId, data); return listLocations(conn, c.orgId); }) };
  },
  '/api/books/stock-items': async (token, json, url) => {
    const c = await caller(token);
    const data = body(ItemBody, json, url);
    return { item: await books(c, async (conn) => (await listItems(conn, c.orgId, await addItem(conn, c.orgId, data)))[0]) };
  },
  '/api/books/stock-receipts': async (token, json, url) => {
    const c = await caller(token);
    const data = body(ReceiptBody, json, url);
    return { receipt: await books(c, (conn) => receiveStock(conn, c.orgId, c.userId, data), { overrideReason: data.override_reason }) };
  },
  '/api/books/stock-moves': async (token, json, url) => {
    const c = await caller(token);
    const data = body(MoveBody, json, url);
    return { move: await books(c, (conn) => recordMove(conn, c.orgId, c.userId, data), { overrideReason: data.override_reason }) };
  },
  '/api/books/allocation-rules': async (token, json, url) => {
    const c = await caller(token);
    const data = body(RuleBody, json, url);
    return { rules: await books(c, async (conn) => { await addRule(conn, c.orgId, data); return listRules(conn, c.orgId); }) };
  },
  '/api/books/capacity': async (token, json, url) => {
    const c = await caller(token);
    const data = body(CapacityBody, json, url);
    return { capacity: await books(c, async (conn) => { await addCapacity(conn, c.orgId, data); return listCapacity(conn, c.orgId); }) };
  },
  '/api/books/should-cost': async (token, json, url) => {
    const c = await caller(token);
    const data = body(SheetBody, json, url);
    return { sheet: await books(c, (conn) => makeSheet(conn, c.orgId, c.userId, data)) };
  },
  '/api/books/initiatives/itac': async (token, json, url) => {
    const c = await caller(token);
    const data = body(ItacLoadBody, json, url);
    return { loaded: await books(c, (conn) => loadItac(conn, c.orgId, c.userId, data)) };
  },
  '/api/books/purchase-orders': async (token, json, url) => {
    const c = await caller(token);
    const data = body(PoBody, json, url);
    return books(c, async (conn) => {
      const { po_id, findings } = await addPurchaseOrder(conn, c.orgId, c.userId, data);
      return { purchase_order: (await listPurchaseOrders(conn, c.orgId, po_id))[0], budget_findings: findings };
    });
  },
  '/api/books/opening': async (token, json, url) => {
    const c = await caller(token);
    const data = body(OpeningBody, json, url);
    return { opening: await books(c, (conn) => importOpening(conn, c.orgId, c.userId, data)) };
  },
  '/api/books/year-close': async (token, json, url) => {
    const c = await caller(token, ['owner', 'admin']);
    const data = body(YearBody, json, url);
    return books(c, (conn) => closeYear(conn, c.orgId, data.fiscal_year));
  },
  '/api/books/year-close/reopen': async (token, json, url) => {
    const c = await caller(token);
    if (c.role !== 'owner') throw new Error("parked call refused (403): Only the organisation's owner can reopen a closed year.");
    const data = body(ReopenBody, json, url);
    return books(c, (conn) => reopenYear(conn, c.orgId, data.fiscal_year, data.reason), { overrideReason: data.reason });
  },
  '/api/books/obligations': async (token, json, url) => {
    const c = await caller(token);
    const data = body(ObligationBody, json, url);
    return { obligation: await books(c, async (conn) => (await listObligations(conn, c.orgId, await addObligation(conn, c.orgId, c.userId, data)))[0]) };
  },
};

/** A parked books route's write, as its handler made it. Throws on a refusal, as a builder's expectStatus would. */
export async function parkedPost<T = any>(token: string | undefined, url: string, json?: unknown): Promise<T> {
  const write = WRITES[url];
  if (!write) throw new Error(`no parked write for ${url}`);
  return write(token, json, url);
}

/** The parked statement import (POST /api/books/bank-accounts/{id}/statements), an OFX file as its handler read one. */
export async function parkedOfxStatement(token: string | undefined, bankAccountId: number, file: { name: string; bytes: Buffer }) {
  const c = await caller(token);
  const statement = parseOfx(file.bytes.toString('utf8'));
  if (!statement.transactions.length) throw new Error('parked statement: no transactions');
  const result = await books(c, (conn) => importStatement(conn, c.orgId, c.userId, bankAccountId, file, statement));
  if (!result) throw new Error(`parked statement: bank account ${bankAccountId} not found`);
  return result;
}

/** The parked reversal (POST /api/books/entries/{id}/reverse), as its handler made it: the reversing entry. */
export async function parkedReverse(token: string | undefined, entryId: number, json: unknown) {
  const c = await caller(token);
  const data = body(ReverseBody, json, `/api/books/entries/${entryId}/reverse`);
  const reversalId = await books(c, (conn) => reverseEntry(conn, c.orgId, entryId, data.posting_date, data.memo), { overrideReason: data.override_reason });
  if (reversalId === null) throw new Error(`parked reversal: entry ${entryId} not found`);
  const [entry] = await books(c, (conn) => listEntries(conn, c.orgId, { entryId: reversalId }));
  return { entry };
}

/** The parked GET routes the flows read as observers, each as its handler read and answered (without `success`). */
const READS: Record<string, (c: Caller, q: URLSearchParams) => Promise<any>> = {
  '/api/books': async (c) => ({ books: await books(c, (conn) => booksStatus(conn, c.orgId)) }),
  '/api/books/opening': async (c) => ({ opening: await books(c, (conn) => openingOf(conn, c.orgId)) }),
  '/api/books/trial-balance': async (c, q) => ({ as_of: q.get('as_of'), ...(await books(c, (conn) => trialBalance(conn, c.orgId, q.get('as_of') ?? undefined))) }),
  '/api/books/reports/balance-sheet': async (c, q) => {
    const asOf = q.get('as_of');
    if (!asOf || !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error('parked balance sheet: as_of as YYYY-MM-DD');
    return { statements: await books(c, (conn) => balanceSheet(conn, c.orgId, asOf)) };
  },
  '/api/books/year-close': async (c, q) => {
    const year = Number(q.get('fiscal_year'));
    if (!Number.isInteger(year) || year < 1990 || year > 2100) throw new Error('parked year-close preview: fiscal_year');
    return books(c, (conn) => previewYearClose(conn, c.orgId, year));
  },
};

/** A parked books route's read, as its handler made it (path and query as the route took them). */
export async function parkedGet<T = any>(token: string | undefined, url: string): Promise<T> {
  const u = new URL(url, 'http://localhost');
  const read = READS[u.pathname];
  if (!read) throw new Error(`no parked read for ${u.pathname}`);
  return read(await caller(token), u.searchParams);
}
