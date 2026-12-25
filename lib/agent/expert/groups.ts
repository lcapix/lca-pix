/** ITAC's groups of changes, by the start of the code (https://itac.university/index/arc), in ITAC's words, lower case. */
const GROUPS: Array<[string, string]> = [
  ['2.11', 'furnaces, ovens and directly fired operations'], ['2.12', 'boilers'], ['2.13', 'fuel switching'], ['2.21', 'steam'], ['2.22', 'heating'], ['2.23', 'heat treating'],
  ['2.24', 'heat recovery'], ['2.25', 'heat containment'], ['2.26', 'cooling'], ['2.27', 'drying'], ['2.31', 'demand management'], ['2.32', 'power factor'], ['2.33', 'generation of power'],
  ['2.34', 'cogeneration'], ['2.35', 'transmission'], ['2.41', 'motors'], ['2.42', 'air compressors'], ['2.43', 'other equipment'], ['2.5', 'industrial design'], ['2.61', 'maintenance'], ['2.62', 'equipment control'],
  ['2.71', 'lighting'], ['2.72', 'space conditioning'], ['2.73', 'ventilation'], ['2.74', 'building envelope'], ['2.8', 'ancillary costs'], ['2.9', 'alternative energy usage'],
  ['3.4', 'water use'], ['3.5', 'recycling'], ['3.7', 'maintenance'], ['3', 'waste minimization / pollution prevention'],
  ['4.1', 'manufacturing enhancements'], ['4.2', 'purchasing'], ['4.3', 'inventory'], ['4.4', 'labor optimization'], ['4.5', 'space utilization'], ['4.6', 'reduction of downtime'], ['4', 'direct productivity enhancements'],
]
export const REUSE_GROUP = 'using a chemical again'
export const GROUP_WORDS = [...GROUPS.map(([, w]) => w), REUSE_GROUP]
export const groupOf = (code: string) => GROUPS.find(([p]) => code.startsWith(p))?.[1] ?? (code.startsWith('reuse:') ? REUSE_GROUP : 'other equipment')
