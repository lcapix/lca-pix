/** Words the reports share (Stage 6): an emission activity as a person names it. */

/** An activity in plain words. */
const ACTIVITY: Record<string, string> = {
  electricity: 'Electricity from the grid', naturalGas: 'Natural gas', propane: 'Propane', lpg: 'LPG (liquefied petroleum gas)',
  fuelOil2: 'Fuel oil No. 2 (diesel)', steam: 'Steam bought', heat: 'Heat bought', water: 'Water', sewerage: 'Sewer', refuse: 'Refuse',
}
export const activityWords = (a: string) => ACTIVITY[a] ?? (a.startsWith('spend:') ? `Spend, ${a.slice(6)}` : a.startsWith('item:') ? `Purchases, ${a.slice(5)}` : a.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()))
