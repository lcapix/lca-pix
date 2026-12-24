/**
 * T4's hand answers (docs/testing/v2-sprint/T4.md), written before the code they check existed. Each number is worked
 * by hand in the comment beside it, from the published value it names; none is copied from the program's output.
 *
 * AR6 100-year values: GHG Protocol, "IPCC Global Warming Potential Values", v2.0, 7 Aug 2024.
 * Blends by weight: EPA SNAP, "Compositions of Refrigerant Blends".
 */
export interface RefrigerantCase { name: string; gas: string; added: string; unit: 'kg' | 'lb' | 'oz'; recovered?: string; firstFill?: boolean; kg: string; outsideKg?: string }

// Component values: HFC-32 771; HFC-125 3,740; HFC-134a 1,530; HFC-143a 5,810; HFO-1234yf 0.501; HFO-1234ze(E) 1.37;
// HCFC-22 1,960 (Montreal Protocol gas: reported outside the scopes).
export const REFRIGERANTS: RefrigerantCase[] = [
  // 0.5 x 771 + 0.5 x 3,740 = 2,255.5; x 2.5
  { name: 'R-410A, 2.5 kg', gas: 'R-410A', added: '2.5', unit: 'kg', kg: '5638.75' },
  // 0.44 x 3,740 + 0.04 x 1,530 + 0.52 x 5,810 = 1,645.6 + 61.2 + 3,021.2 = 4,728; x 4
  { name: 'R-404A, 4 kg', gas: 'R-404A', added: '4', unit: 'kg', kg: '18912' },
  // 1.2 x 1,530
  { name: 'HFC-134a, 1.2 kg', gas: 'HFC-134a', added: '1.2', unit: 'kg', kg: '1836' },
  // 0.23 x 771 + 0.25 x 3,740 + 0.52 x 1,530 = 177.33 + 935 + 795.6 = 1,907.93; 10 lb = 4.5359237 kg
  { name: 'R-407C, 10 lb', gas: 'R-407C', added: '10', unit: 'lb', kg: '8654.224904941' },
  // 0.5 x 3,740 + 0.5 x 5,810 = 4,775; x 3
  { name: 'R-507A, 3 kg', gas: 'R-507A', added: '3', unit: 'kg', kg: '14325' },
  // 0.8 x 771
  { name: 'HFC-32, 0.8 kg', gas: 'R-32', added: '0.8', unit: 'kg', kg: '616.8' },
  // Outside the scopes: 5 x 1,960 = 9,800; nothing in scope 1
  { name: 'HCFC-22, 5 kg', gas: 'R-22', added: '5', unit: 'kg', kg: '0', outsideKg: '9800' },
  // 0.26 x 771 + 0.26 x 3,740 + 0.21 x 1,530 + 0.20 x 0.501 + 0.07 x 1.37 = 200.46 + 972.4 + 321.3 + 0.1002 + 0.0959 = 1,494.3561; x 2
  { name: 'R-448A, 2 kg', gas: 'R-448A', added: '2', unit: 'kg', kg: '2988.7122' },
  // 0.651 x 3,740 + 0.315 x 1,530 = 2,434.74 + 481.95 = 2,916.69; 6 kg put in less 1 kg taken out = 5 kg
  { name: 'R-422D, 6 kg in, 1 kg taken out', gas: 'R-422D', added: '6', unit: 'kg', recovered: '1', kg: '14583.45' },
  // 7% HFC-125 + 46% HFC-143a = 261.8 + 2,672.6 = 2,934.4, x 2 = 5,868.8; 47% HCFC-22 = 921.2, x 2 = 1,842.4 outside
  { name: 'R-408A, 2 kg', gas: 'R-408A', added: '2', unit: 'kg', kg: '5868.8', outsideKg: '1842.4' },
]

// EPA GHG Emission Factors Hub 2025, Tables 8 and 10, gas by gas, at AR6: CO2 + CH4 x 27/1,000 + N2O x 273/1,000.
export const TRIPS = [
  // 0.297 + 0.0059 x 0.027 + 0.0053 x 0.273 = 0.297 + 0.0001593 + 0.0014469 = 0.2986062 a vehicle-mile; x 1,000
  { name: 'a car, 1,000 miles', category: 6, mode: 'car', distance: '1000', unit: 'mile', times: 1, kg: '298.6062' },
  // 0.129 + 0.0000162 + 0.0011193 = 0.1301355 a passenger-mile; 1,000 miles, there and back
  { name: 'a 1,000 mile flight, twice', category: 6, mode: 'air', distance: '1000', unit: 'mile', times: 2, kg: '260.271' },
  // under 300 miles: 0.207 + 0.0001728 + 0.0018018 = 0.2089746; x 250
  { name: 'a 250 mile flight', category: 6, mode: 'air', distance: '250', unit: 'mile', times: 1, kg: '52.24365' },
  // 20 miles a day x 230 days = 4,600 x 0.2986062
  { name: 'a commute by car, 20 miles, 230 days', category: 7, mode: 'car', distance: '20', unit: 'mile', times: 230, kg: '1373.58852' },
]
export const FREIGHT = [
  // 0.186 + 0.0000432 + 0.0014742 = 0.1875174 a short ton-mile; 12,000 lb = 6 short tons x 500 miles = 3,000
  { name: '12,000 lb by truck, 500 miles', category: 4, mode: 'truck', distance: '500', unit: 'mile', weight: '12000', weightUnit: 'lb', kg: '562.5522' },
  // 0.021 + 0.0000432 + 0.0001365 = 0.0211797; 20 short tons x 1,200 miles = 24,000
  { name: '20 short tons by rail, 1,200 miles', category: 9, mode: 'rail', distance: '1200', unit: 'mile', weight: '20', weightUnit: 'short ton', kg: '508.3128' },
]

/**
 * Generator size in one month. EPA, "Hazardous Waste Generator Regulatory Summary" (quantity limits, 40 CFR 260.10):
 * very small: at most 100 kg, at most 1 kg acute, at most 100 kg acute spill residue; small: over 100 and under 1,000 kg;
 * large: 1,000 kg or more, or over 1 kg acute, or over 100 kg acute spill residue.
 */
export type Size = 'very_small' | 'small' | 'large'
export interface MonthCase { name: string; lines: Array<{ quantity: string; unit: string; codes: string[]; residue?: boolean; month?: string }>; size: Size }
const w = (quantity: string, unit = 'K', codes = ['D001'], residue = false) => ({ quantity, unit, codes, residue })
export const MONTHS: MonthCase[] = [
  { name: '50 kg', lines: [w('50')], size: 'very_small' },
  { name: '100 kg exactly: at most 100 is very small', lines: [w('100')], size: 'very_small' },
  { name: '101 kg', lines: [w('101')], size: 'small' },
  { name: '999 kg', lines: [w('999')], size: 'small' },
  { name: '1,000 kg exactly: 1,000 or more is large', lines: [w('1000')], size: 'large' },
  { name: '5,000 kg', lines: [w('5000')], size: 'large' },
  { name: '1 kg acute exactly: at most 1 is very small', lines: [w('1', 'K', ['P030'])], size: 'very_small' },
  { name: '2 kg acute', lines: [w('2', 'K', ['P030'])], size: 'large' },
  { name: '1 kg acute and 100 kg other: each has its own limit', lines: [w('1', 'K', ['P030']), w('100')], size: 'very_small' },
  { name: '1 kg acute and 500 kg other', lines: [w('1', 'K', ['P030']), w('500')], size: 'small' },
  { name: '2 kg acute and 50 kg other', lines: [w('2', 'K', ['F027']), w('50')], size: 'large' },
  { name: '100 kg acute spill residue exactly', lines: [w('100', 'K', ['P030'], true)], size: 'very_small' },
  { name: '101 kg acute spill residue', lines: [w('101', 'K', ['P030'], true)], size: 'large' },
  { name: '220 lb = 99.79 kg', lines: [w('220', 'P')], size: 'very_small' },
  { name: '221 lb = 100.24 kg', lines: [w('221', 'P')], size: 'small' },
  { name: '2,204 lb = 999.72 kg', lines: [w('2204', 'P')], size: 'small' },
  { name: '2,205 lb = 1,000.17 kg', lines: [w('2205', 'P')], size: 'large' },
  { name: '60 kg and 50 kg in one month = 110 kg', lines: [w('60'), w('50')], size: 'small' },
  { name: '1 short ton = 907.18 kg', lines: [w('1', 'T')], size: 'small' },
  { name: '3 lb acute = 1.36 kg', lines: [w('3', 'P', ['P105'])], size: 'large' },
]

/**
 * TRI. EPA, "TRI Reporting: Advanced Concepts" RY 2025, slides 13 to 15, and "Basic Concepts" RY 2025: over 25,000 lb
 * made or processed, over 10,000 lb otherwise used, each counted apart; special concern: over 100 lb, 10 lb or 0.1 g;
 * ten or more full-time staff (20,000 hours); a covered industry.
 */
export interface TriCase { name: string; cas: string; made?: string; processed?: string; used?: string; unit: 'lb' | 'kg' | 'g'; alloy?: boolean; hours?: string; naics?: string; over: boolean; why?: string }
export const TRI: TriCase[] = [
  { name: 'toluene processed, 25,000 lb exactly: not more than', cas: '108-88-3', processed: '25000', unit: 'lb', over: false },
  { name: 'toluene processed, 25,001 lb', cas: '108-88-3', processed: '25001', unit: 'lb', over: true },
  { name: 'toluene otherwise used, 10,000 lb exactly', cas: '108-88-3', used: '10000', unit: 'lb', over: false },
  { name: 'toluene otherwise used, 10,001 lb', cas: '108-88-3', used: '10001', unit: 'lb', over: true },
  { name: 'xylene made 24,000 and processed 24,000: not added together', cas: '1330-20-7', made: '24000', processed: '24000', unit: 'lb', over: false },
  { name: 'xylene made, 30,000 lb', cas: '1330-20-7', made: '30000', unit: 'lb', over: true },
  { name: 'lead, 100 lb exactly', cas: '7439-92-1', processed: '100', unit: 'lb', over: false },
  { name: 'lead, 100.5 lb', cas: '7439-92-1', processed: '100.5', unit: 'lb', over: true },
  { name: 'mercury, 10 lb exactly', cas: '7439-97-6', used: '10', unit: 'lb', over: false },
  { name: 'mercury, 11 lb', cas: '7439-97-6', used: '11', unit: 'lb', over: true },
  { name: 'lead in stainless steel, brass or bronze, 20,000 lb processed: 25,000 applies', cas: '7439-92-1', processed: '20000', unit: 'lb', alloy: true, over: false },
  { name: 'PFOA, 101 lb otherwise used', cas: '335-67-1', used: '101', unit: 'lb', over: true },
  { name: 'benzo[g,h,i]perylene, 10.2 lb made', cas: '191-24-2', made: '10.2', unit: 'lb', over: true },
  { name: 'dioxins, 0.1 g exactly', cas: 'N150', made: '0.1', unit: 'g', over: false },
  { name: 'dioxins, 0.2 g', cas: 'N150', made: '0.2', unit: 'g', over: true },
  { name: 'toluene, 50,000 lb, 18,000 staff hours: under ten full-time', cas: '108-88-3', processed: '50000', unit: 'lb', hours: '18000', over: false, why: 'staff' },
  { name: 'toluene, 50,000 lb, 20,000 staff hours: ten full-time', cas: '108-88-3', processed: '50000', unit: 'lb', hours: '20000', over: true },
  { name: 'toluene, 50,000 lb, a restaurant (NAICS 722511): not a covered industry', cas: '108-88-3', processed: '50000', unit: 'lb', naics: '722511', over: false, why: 'industry' },
  { name: 'water is not on the list', cas: '7732-18-5', processed: '900000', unit: 'lb', over: false, why: 'not listed' },
  // 11,340 kg / 0.45359237 = 25,000.42 lb
  { name: 'toluene processed, 11,340 kg = 25,000.42 lb', cas: '108-88-3', processed: '11340', unit: 'kg', over: true },
]

/** A target, its straight path and its gap. (Two sites on two grids: TWO_SITES below.) */
export const TARGET = {
  // Base year 2022 1,000,000 kg; 30% less by 2030 = 700,000 kg. The straight path in 2024: 1,000,000 - 300,000 x 2/8 = 925,000.
  base: '1000000', baseYear: 2022, targetYear: 2030, cut: '30', end: '700000', path2024: '925000',
  // 2024 actual 950,000: 25,000 over the path. Accepted cuts take off 100,000 a year: 850,000 in 2030, 150,000 still to find.
  actual2024: '950000', overPath: '25000', acceptedCuts: '100000', where: '850000', gap: '150000',
}

/**
 * Two sites on two grids, 2024. eGRID2023 rates (EPA hub 2025, Table 6), gas by gas at AR6 (CH4 27, N2O 273):
 * RFCW 0.413358726781 + 0.00003220505827 x 27 + 0.0000045359237 x 273 = 0.41546657052439 kg a kWh;
 * SRVC 0.267710216774 + 0.00002041165665 x 27 + 0.00000272155422 x 273 = 0.26900431580561 kg a kWh; gas 53.1143 kg an MMBtu.
 */
export const TWO_SITES = {
  // North, RFCW: 120,000 kWh x 0.41546657052439 = 49,855.988; 1,000 MMBtu x 53.1143 = 53,114.300
  north: { kwh: 120000, mmbtu: 1000, scope1: '53114.300', scope2: '49855.988' },
  // South, SRVC: 80,000 kWh x 0.26900431580561 = 21,520.345; 2.5 kg of R-410A = 5,638.750
  south: { kwh: 80000, scope1: '5638.750', scope2: '21520.345' },
  // The company: 53,114.300 + 5,638.750 = 58,753.050; 49,855.98846 + 21,520.34526 = 71,376.33373
  // (Rounded once. The ledger keeps each posting to the gram, 49,855.988 + 21,520.345 = 71,376.333, so its total is 1 g less.)
  company: { scope1: '58753.050', scope2: '71376.334', total: '130129.384' },
  // On one grid by mistake: 200,000 x 0.41546657052439 = 83,093.314
  oneGridByMistake: '83093.314',
}

/** The three made-up logs in tests/fixtures/t4, as Records should count them. */
export const LOGS = {
  // 10 lb of R-410A = 4.5359237 kg x 2,255.5 = 10,230.77590535; 6 - 2 = 4 lb of HFC-134a = 1.81436948 kg x 1,530 = 2,775.9853044.
  // The row with no gas is refused, the total row is not a visit.
  refrigerant: { kg: '13006.76120975', counted: 2, refused: 1 },
  // FREIGHT's two loads (40,000 lb = 20 short tons): 562.5522 in, 508.3128 out. A drone is not a mode EPA gives: refused.
  freight: { in: '562.5522', out: '508.3128', counted: 2, refused: 1 },
  // TRIPS's flight, twice, and the car: 260.271 + 298.6062
  travel: { kg: '558.8772', counted: 2, refused: 0 },
}
