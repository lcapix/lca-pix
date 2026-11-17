# Answer sets

Real files, each with the reading a correct reader must give, worked out by hand before any reader code is written
(redesign session 4, `research/v2/redesign/04-intake.md`; stage A of `06-build-stages.md`). Readers are scored on
them side by side, so a new reader earns its place only by beating the one before it.

```
pnpm test:answers                                 read every file, score it, compare with the recorded baseline
ANSWERS_UPDATE_BASELINE=1 pnpm test:answers       record the baseline (only after reading tests/answers/out/scores.md)
```

Corpus files live beside the repository in `../corpus` (set `ANSWERS_CORPUS_DIR` to move it); they are not committed,
so this suite is not part of `pnpm test` or CI. Every file is checked against the sha256 its reading was worked from.

## Files

- `expected/<id>.json`: one per file. `file` (where and which bytes), `kind`, `lines`, `totals`, `values`,
  `questions` (what a person must be asked, by code and count), `flags` (problems a reader must raise), `notFlags`
  (tempting false alarms), `afterAnswers` (numbers reachable only once the questions are answered), and `worked`
  (how every number was obtained). Nothing in them is invented: each is read from the file itself, by eye or with a
  plain csv/xml read that shares no code with any LCAPIX reader.
- `baseline-v2.json`: the recorded scores of baseline (a), V2 as of `21a6292`, in two modes: `v2-default` (what a
  newcomer gets: the import screen starts on Routing) and `v2-kind-picked` (a person picked the right kind and named
  no columns). Books documents are recognised from their bytes, so both modes read them the same.
- `out/` (not committed): `scores.md`, the table, and `readings.json`, every raw reading, to look at.

## How a reading is scored (`lib/answers/score.ts`)

- **Lines read:** a source row counts only when its quantity, amount or time was read. A row that became a line
  holding only its name is not read, and a step made for the whole file is not a row (found by looking at the
  first run: V2 made 60 lines of bare part numbers from the rover list, which a count of rows had called 60 read).
- **Invented steps:** process steps made from rows of a file that is not a routing (V2 turns the Digi-Key order's
  34 capacitors into 34 operations when left on Routing).
- **Totals and values:** equal to the cent (a difference under 0.005 is equal); text values exactly.
- **Must-never** (04 section 5): a number with no source; a pack read as a piece, or an order as per product,
  without a question; totals that do not tie without a flag; an OCR reading not said to be one. The same file counted
  twice is an intake check (Books keeps one copy per sha256), tested at the intake, not here.

## Held-out files

Files marked `heldOut` are never read while a reader is being built. Their readings are written just before their
single run at the end of stage C2, so they cannot shape the reader (04, gate 6).

## Keys and the live services check (stage C2)

- `keys/material-class.json` and `keys/name-matching.json`: answer keys for the two bake-offs (the model's typed
  choices, and matching names by spelling or by meaning), worked by plain reads before any reader code.
- `services.test.ts` calls the local services (`~/lca/lcapix-services/serve.py`, `LCAPIX_SERVICES_URL`) through the
  app's client with real files. Start the services first: when they are down this suite fails and says so.
