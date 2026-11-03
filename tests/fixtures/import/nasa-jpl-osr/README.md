# NASA JPL Open Source Rover: published parts lists

Two real bills of materials, as published, used by the study import's column-map tests (V2 pilot step 2d): a plant's
own export whose headers our readers do not all recognise.

| File | Source | Licence | Bytes | SHA-256 |
|---|---|---|---|---|
| `parts_list.csv` | `github.com/nasa-jpl/open-source-rover`, `parts_list/parts_list.csv` (master at `a78f9eb`) | Apache License 2.0 (the repository's) | 11,157 | `325e00b30f1f3bd914cc07de9a2b89eb81ccdeee3b32535cb7b7ae524a5f915e` |
| `digikey_bom.csv` | the same repository, `parts_list/digikey_bom.csv` | Apache License 2.0 | 3,597 | `8e05e1bdf4574ce0ab4dcf1ad8115d36fde0942e257e28dcaabac7b783a46f98` |

Downloaded 2026-11-03 with Shreya's OK. Not edited.

- `parts_list.csv`: the rover's mechanical parts, 60 lines in 8 columns (`assembly, short name, part #, long name, link,
  cost pp , # req in assy, assembly multiplier`). Only `part #` matches the BOM reader's header wording, so the
  quantity per assembly and the price per part are unknown columns until a person names their roles. The total
  needed is `# req in assy` x `assembly multiplier` (read from the column names and the rows: a drive wheel's parts
  have multiplier 6, the rover's six wheels). With those roles the 60 lines come to 172 parts and $1,330.38.
- `digikey_bom.csv`: the electronics order as Digi-Key exports it, 34 lines, a different header row (`Index, Quantity,
  Part Number, Manufacturer Part Number, Description, Customer Reference, Available, Backorder, Unit Price,
  Extended Price USD`), opening with a byte-order mark.
