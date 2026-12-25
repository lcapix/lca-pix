#!/usr/bin/env python3
"""Write the hand match of the LumenPnP parts list (S5): tests/fixtures/factors/lumenpnp/hand-match.csv.

The answers were set by reading each line and the maker's own files (folder, 3D model, notes), BEFORE the matcher was
scored on them. The 100 scored lines are drawn by a fixed seed; the other 40 are kept back and scored once at the end.

    python3 -I scripts/factor-import/lumenpnp_hand_match.py <lumenpnp clone>/bom.json <volumes.txt>

volumes.txt: one JSON row a model, [file name, solid volume in mm3, ...], read from the maker's own models.
"""
import csv, json, random, sys

SEED = 20261224
bom = json.load(open(sys.argv[1]))['parts']
vol = {}
for l in open(sys.argv[2]):
    r = json.loads(l)
    vol[r[0].rsplit('.', 1)[0].lower()] = r[1]

# The right answers, as groups of USLCI datasets a person would accept. '' = USLCI has nothing right: offer nothing.
STEEL = 'steel_hrc|steel_crc|steel_hdg|steel_phrc|steel_billets'
ALU = 'al_ingot_mix|al_extrusion|al_casting'
PLA, NONE = 'pla', ''
A = {}
def put(ids, answer, basis, density=None):
    for i in ids: A[i] = (answer, basis, density)

FDM = "the maker's folder src/FDM (3D printed); the notes of its other printed parts say PLA"
put([0, 1, 3, 4, 5, 32, 37, 42, 43, 44, 45, 46, 47, 48], PLA, FDM + '; this line itself names no material', 1.24)
put([14, 28], PLA, 'the note says print in white filament; PLA like the other printed parts', 1.24)
put([8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 29, 30, 31, 33, 34, 35, 36, 38, 39, 41], PLA, 'the note says PLA', 1.24)
put([40], 'pet', 'the note says PETG, a PET with glycol: PET resin is the nearest USLCI has', 1.27)
put([2], 'steel_plate|steel_hrc', 'the note says A36 powdercoated steel', 7.85)
put([78], NONE, "the maker's model names no metal and the line has no note: not known")
put([6, 7, 69, 71, 73, 74, 75, 79, 80, 81], NONE, 'a circuit board: USLCI has none')
put([49, 50, 82], STEEL, "a screw (maker's folder src/FST); screws of this kind are steel", 7.85)
put([51, 52, 72], STEEL, 'a hardened steel linear rail with its carriage')
put([53], 'steel_hdg|steel_hrc|steel_crc', "the maker's model says Zinc Plated Steel", 7.85)
put(range(54, 60), NONE, 'a pick-up nozzle: material not stated anywhere in the files')
put([60, 110], NONE, 'a toothed belt (rubber on fibre cord): USLCI has none')
put([61, 62], NONE, "the maker's model says BRASS: USLCI has none")
put([63], STEEL, 'a compression spring from a spring maker: spring steel', 7.85)
put([64], NONE, 'nitrile rubber: USLCI has none')
put([65, 111], NONE, 'a stepper motor: USLCI has none')
put([66, 112], NONE, 'a machined adapter or holder: material not stated, or brass')
put([67, 68], NONE, 'a valve or pump: USLCI has none')
put([70, 121], NONE, 'a drag chain link: moulded nylon as a rule, not stated; USLCI has none')
put([76, 77], NONE, 'a camera: USLCI has none')
put(range(83, 107), STEEL, 'a screw or nut to a DIN or ISO steel fastener standard, or sold as one', 7.85)
put([107], PLA, 'the line says PLA filament')
put([108, 109], ALU, "the line's own source says aluminum", 2.70)
put([113], STEEL, 'a dowel pin: steel', 7.85)
put([114], NONE, 'a grease: USLCI has none')
put([115], NONE, 'a push-in tube fitting: plastic not stated')
put([116, 117, 120, 122, 123, 124] + list(range(127, 134)), NONE, 'a cable or harness: USLCI has none')
put([118, 119], 'pvc', 'the line says PVC')
put([125, 126], NONE, 'polyurethane: USLCI has only its polyols')
put([134], NONE, 'a power supply: USLCI has none')
put([135], NONE, 'a zip tie: nylon; USLCI has none')
put([136, 137], NONE, 'rubber: USLCI has none for these')
put([138], 'al_extrusion', "v-slot extrusion; the maker's DESIGN_DECISIONS.md says aluminum extrusion", 2.70)
put([139], ALU, "the maker's DESIGN_DECISIONS.md says aluminum brackets", 2.70)

# Weights the models do not give, from general knowledge of such parts, marked 'estimate'. Grams a piece.
EST = {51: 340 + 54, 52: 357 + 54, 72: 30 + 16, 65: 110, 111: 280, 67: 40, 68: 200, 69: 120, 134: 450, 76: 20, 77: 20,
       120: 60, 110: 9, 118: 21, 119: 21, 125: 9.6, 126: 9.6, 107: 1000,
       83: 1.2, 84: 3.5, 85: 0.6, 86: 1.2, 87: 0.6, 88: 0.9, 89: 0.45, 90: 2.6, 91: 0.8, 92: 0.38, 93: 1.2, 94: 0.5, 95: 1.2,
       96: 1.9, 97: 2.6, 98: 3.3, 99: 4.4, 100: 6.6, 101: 0.7, 102: 0.8, 103: 0.55, 104: 1.7}
ALIAS = {106: 'm3-cap-nut', 105: 'm5-tslot-nut', 113: '2mm-pin', 23: 'y-gantry-left', 31: 'y-gantry-left'}

draw = set(random.Random(SEED).sample(range(len(bom)), 100))
w = csv.writer(open('tests/fixtures/factors/lumenpnp/hand-match.csv', 'w', newline=''), lineterminator='\n')
w.writerow(['line', 'set', 'name', 'notes', 'quantity', 'right', 'basis', 'grams_each', 'weight_basis'])
for i, p in enumerate(bom):
    right, basis, rho = A[i]
    v = vol.get(ALIAS.get(i, p['name'].lower()))
    if i in EST: g, wb = EST[i], 'estimate'
    elif rho and v: g, wb = round(v * rho / 1000, 3), "maker's model volume x density"
    else: g, wb = '', 'not known'
    w.writerow([i + 1, 'scored' if i in draw else 'kept back', p['name'], (p.get('notes') or '').strip(), p['quantity'], right, basis, g, wb])
print(len(bom), 'lines;', len(draw), 'scored;', sum(1 for i in draw if A[i][0]), 'of them have a right USLCI factor')
