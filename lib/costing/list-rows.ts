/**
 * Plan item 2: rows of `assets` an asset list made (lib/plant/asset-rows.ts) are tagged `list:d<document>:r<row>`. This
 * file has no imports so the books' readers can leave those rows out without pulling in the plant's code.
 */

/** The tag every row made from a list starts with; the register's own assets may not use it (addAsset says so). */
export const LIST_TAG = 'list:'

/** SQL: is the row (alias `a`) one a list made? (`left`, not LIKE: the tag's ci collation is nondeterministic.) */
export const isListSql = (a: string) => `left(COALESCE(${a}.tag, ''), ${LIST_TAG.length}) = '${LIST_TAG}'`

/**
 * SQL for the books' own readers of `assets` (alias `a`): true for every row of the register, and for a row a list made
 * only when the company keeps its books in LCAPIX. Elsewhere its depreciation is already in the profit and loss the
 * company reads in, so the books forecast, the depreciation run, the year-close check, the tax book's 40% test and the
 * year-end export leave it out.
 */
export const BOOKS_ONLY = (a: string) =>
  `(NOT ${isListSql(a)} OR COALESCE((SELECT s.books_kept_in FROM org_settings s WHERE s.org_id = ${a}.org_id), 'lcapix') = 'lcapix')`
