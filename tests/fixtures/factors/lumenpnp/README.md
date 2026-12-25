# LumenPnP parts list, hand matched

`hand-match.csv` holds the part names, notes and quantities of `bom.json` from https://github.com/opulo-inc/lumenpnp
(commit 64cf68d5b7980f095ef11913065e7f45a1e3e447), Copyright Opulo Inc., licensed under CERN-OHL-W v2
(https://ohwr.org/cern_ohl_w_v2.txt). Changed 2026-12-24: put in a table; the columns `set`, `right`, `basis`,
`grams_each` and `weight_basis` are ours. LCAPIX is not connected with Opulo.

`right` lists the USLCI picks a person would accept (keys of `lib/factors/uslci-picked.ts`); empty means USLCI has
nothing right, so nothing should be offered. Written by `scripts/factor-import/lumenpnp_hand_match.py`.
