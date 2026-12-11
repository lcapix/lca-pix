/**
 * ITAC's own words for its codes, as reference data with its source (like ITAC's production units in lib/intake/rules.ts),
 * never a description written by a builder.
 *
 * ARC wording: decoded by discovery 2026-12-03, each verified on https://itac.university/index/arc/<code> (answer set
 * research/v2/redesign/answer-sets/itac-tt0355-gt1003.md, "Decoded 2026-12-03"). ITAC prints them in capitals; the
 * words here are the answer set's sentence case, unchanged otherwise (2.9114 keeps ITAC's own spelling, "electricty").
 * 2.6211 added 2026-12-11 from its page (ITAC: "CONSERVE ENERGY BY EFFICIENT USE OF VENDING MACHINES"), the code
 * CC0015's recommendations file names in row 4.
 * A code not listed is shown as "ITAC recommendation <code>" with the same link.
 */
export const ARC_SOURCE = (code: string) => `https://itac.university/index/arc/${code}`

export const ITAC_ARC: Readonly<Record<string, string>> = {
  '2.2123': 'Insulate feedwater tank',
  '2.2135': 'Repair and eliminate steam leaks',
  '2.2437': 'Recover waste heat from equipment',
  '2.2511': 'Insulate bare equipment',
  '2.2694': 'Use highest temperature for chilling or cold storage',
  '2.3413': 'Burn fossil fuel to produce steam to drive a steam turbine-generator and use steam exhaust for heat',
  '2.4111': 'Utilize energy-efficient belts and other improved mechanisms',
  '2.4146': 'Use adjustable frequency drive or multiple speed motors on existing system',
  '2.4157': 'Establish a predictive maintenance program',
  '2.4224': 'Upgrade controls on compressors',
  '2.4226': 'Use / purchase optimum sized compressor',
  '2.4231': 'Reduce the pressure of compressed air to the minimum required',
  '2.4236': 'Eliminate leaks in inert gas and compressed air lines/ valves',
  '2.4239': 'Eliminate or reduce compressed air usage',
  '2.4322': 'Use or replace with energy efficient substitutes',
  '2.4323': 'Use optimum size and capacity equipment',
  '2.4324': 'Replace hydraulic / pneumatic equipment with electric equipment',
  '2.5122': 'Replace high resistance ducts, pipes, and fittings',
  '2.6211': 'Conserve energy by efficient use of vending machines',
  '2.6212': 'Turn off equipment during breaks, reduce operating time',
  '2.6218': 'Turn off equipment when not in use',
  '2.6231': 'Utilize controls to operate equipment only when needed',
  '2.6232': 'Install set-back timers',
  '2.7111': 'Reduce illumination to minimum necessary levels',
  '2.7142': 'Utilize higher efficiency lamps and/or ballasts',
  '2.7224': 'Reduce space conditioning during non-working hours',
  '2.7444': 'Close holes and openings in building such as broken windows',
  '2.8114': 'Change rate schedules or other changes in utility service',
  '2.9114': 'Use solar heat to make electricty',
}

/** An ARC code as ITAC writes it (four places: the books keep it as a number, so 2.7110 would read 2.711). */
export const arcCode = (arc: number | string) => Number(arc).toFixed(4)

/** The label a cut shows for its ARC code, and where the words are from. */
export function arcLabel(arc: number | string): { words: string; source: string; decoded: boolean } {
  const code = arcCode(arc)
  const words = ITAC_ARC[code]
  return words ? { words, source: ARC_SOURCE(code), decoded: true } : { words: `ITAC recommendation ${code}`, source: ARC_SOURCE(code), decoded: false }
}
