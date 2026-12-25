// How many rows each part of an opening takes (T9): the check and the post refuse more (lib/ledger/opening.ts), and the
// page refuses a file that would need more rows matched by hand before it draws one. A 40,000-row ledger, drawn a row
// at a time with a choice of account on each, stopped the browser. Browser-safe: no server imports.

export const OPENING_ROWS = { accounts: 2000, bills: 5000, invoices: 5000, assets: 2000 } as const

export function tooManyRows(name: string, rows: number, most: number): string {
  return `${name} has ${rows.toLocaleString('en-US')} rows, and this part takes at most ${most.toLocaleString('en-US')}. Nothing was read. Export a report with one row for each account, bill, invoice or asset, as of the last day of the old books.`
}
