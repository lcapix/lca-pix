/**
 * Plan item 2: rows of `assets` an asset list made (lib/plant/asset-rows.ts) are tagged `list:d<document>:r<row>`. Since
 * migrate-293 they keep the tax book only (method 'macrs'), so the books' readers leave them out by their method. This
 * file has no imports so the register can keep the tag for them without pulling in the plant's code.
 */

/** The tag every row made from a list starts with; the register's own assets may not use it (addAsset says so). */
export const LIST_TAG = 'list:'

/** SQL: is the row (alias `a`) one a list made? (`left`, not LIKE: the tag's ci collation is nondeterministic.) */
export const isListSql = (a: string) => `left(COALESCE(${a}.tag, ''), ${LIST_TAG.length}) = '${LIST_TAG}'`
