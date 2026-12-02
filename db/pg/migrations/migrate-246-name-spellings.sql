-- migrate-246: an item keeps each spelling of a name it goes by (S7, Stage 3 gate, 2026-12-02). Evonik's matt paint
-- says "ACTICIDE MV" and its trim paint "Acticide MV": one item by the name rule (case and spaces), and both spellings
-- are its names, each with the CSV row it came from. Migration 245 kept one row per normalised name, and the ci
-- collation made the two spellings the same text, so the second was never kept. One row per exact spelling now; the
-- rules still match on the normalised name.

DROP INDEX item_identities__one;
CREATE UNIQUE INDEX item_identities__one ON item_identities (org_id, kind, coalesce(vendor_id, 0), (name COLLATE "C"), coalesce(item_id, 0));
