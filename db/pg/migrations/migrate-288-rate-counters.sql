-- migrate-288: rate-limit counters in Postgres (security S7, decision S-D4; doc 15 R6.3, gaps 5 and 13). Table named in
-- doc 15 before building (Shreya, 2026-12-09: "Yes, as named").
--
-- One row per caller per limit per window: a fixed window, counted by one atomic upsert
-- (INSERT ... ON CONFLICT DO UPDATE SET hits = hits + 1 RETURNING hits), so every server process shares the count,
-- where the in-memory store counted per process. The caller (an address, an email, a user id) is stored only as the
-- SHA-256 of the limit's key, never as text. Rows past their window are deleted by the limiter itself (expires_at).
-- Not a company's data: no org_id and no row-level scope; only the limiter reads or writes it.

CREATE TABLE rate_counters (
  -- The limit's id (RATE_LIMITS in lib/rate-limit.ts), as text so the table reads without the code.
  policy character varying(40) COLLATE ci NOT NULL CHECK (length(btrim(policy)) > 0),
  -- SHA-256 (hex) of the whole key: the limit's id and the caller's parts. (Every text column is ci, as the schema
  -- test asks; the pattern is checked under "C", since a case-blind collation cannot run a regular expression.)
  key_hash character(64) COLLATE ci NOT NULL CHECK ((key_hash COLLATE "C") ~ '^[0-9a-f]{64}$'),
  window_start timestamp with time zone NOT NULL,
  hits integer NOT NULL DEFAULT 1 CHECK (hits > 0),
  expires_at timestamp with time zone NOT NULL CHECK (expires_at > window_start),
  PRIMARY KEY (policy, key_hash, window_start)
);
CREATE INDEX rate_counters__expires ON rate_counters (expires_at);
