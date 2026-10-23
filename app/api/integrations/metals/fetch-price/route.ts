// app/api/integrations/metals/fetch-price/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { guardRateLookup, parseLookupBody } from '@/lib/integrations/rate-lookup';
import { fetchMetalPrice, METAL_SYMBOL_TO_SUBSTANCE } from '@/lib/integrations/metals/client';
import { getOrFetchRate } from '@/lib/integrations/cost-rates';
import { pickMaterialRate, REFERENCE_VINTAGE } from '@/lib/integrations/reference-rates';
import { logIntegration } from '@/lib/integrations/log';
import { logFailure } from '@/lib/integrations/route-errors';

const VALID_SYMBOLS = Object.keys(METAL_SYMBOL_TO_SUBSTANCE) as [string, ...string[]];

// Open to any signed-in user (the price comes from Metals-API, not the
// caller); see lib/integrations/rate-lookup.ts.
const Body = z.object({ symbol: z.enum(VALID_SYMBOLS) }).strict();

/** Neither a live answer nor a published price for this metal. */
class NoPublishedPrice extends Error {
  constructor(symbol: string) {
    super(`No live price and no published reference price for ${symbol}`)
  }
}

export async function POST(request: NextRequest) {
  const guard = await guardRateLookup(request);
  if (guard.response) return guard.response;
  const userId = guard.userId;

  const parsed = await parseLookupBody(request, Body, `symbol must be one of ${VALID_SYMBOLS.join(', ')}`);
  if (parsed.response) return parsed.response;
  const { symbol } = parsed.data;

  try {
    const rate = await getOrFetchRate({
      type: 'material',
      key: symbol,
      region: 'Global',
      maxAgeDays: 1,   // metal prices move daily
      fetcher: async () => {
        const p = await fetchMetalPrice(symbol);
        if (!p) throw new Error(`Metals-API returned no data for ${symbol}`);
        return {
          rateValue: p.pricePerKg,
          unit: '$/kg',
          source: `Metals-API ${new Date().toISOString().slice(0,10)}`,
          effectiveDate: new Date().toISOString().slice(0,10),
        };
      },
      // When no live key / the API fails: the USGS published annual price for
      // this metal, when USGS publishes one; otherwise the lookup fails and
      // says so (no generic price).
      staticFallback: () => {
        const ref = pickMaterialRate(METAL_SYMBOL_TO_SUBSTANCE[symbol] ?? symbol);
        if (!ref) throw new NoPublishedPrice(symbol);
        return {
          rateValue: ref.rate,
          unit: '$/kg',
          source: `Reference ${REFERENCE_VINTAGE} (${ref.label})`,
          effectiveDate: `${REFERENCE_VINTAGE}-01`,
        };
      },
    });
    await logIntegration({
      source: 'metals', action: 'fetch_price',
      recordsAffected: 1, executedBy: userId,
      details: { symbol, rate: rate.rateValue },
    });
    return NextResponse.json({ success: true, rate });
  } catch (err) {
    // No live answer and no published price is an answer, not a fault: say so.
    if (err instanceof NoPublishedPrice) {
      return NextResponse.json(
        { error: `No price for ${symbol}: Metals-API did not answer (it needs a key) and no published price is on file. Enter the price from your purchase.` },
        { status: 404 },
      );
    }
    await logFailure(
      { source: 'metals', action: 'fetch_price', executedBy: userId, details: { symbol } },
      err, 'Metals fetch-price failed',
    );
    return NextResponse.json({ error: 'Could not fetch the metal price' }, { status: 500 });
  }
}
