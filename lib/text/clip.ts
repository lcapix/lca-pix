/**
 * A label cut to fit a column, at a word, never inside one (LANG-1): "... per 1 PC at plant…" rather than "... stand".
 * Text that fits is returned as it is.
 */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text
  const room = max - 1
  const space = text.lastIndexOf(' ', room)
  const cut = space > room * 0.6 ? space : room
  return `${text.slice(0, cut).replace(/[\s,;:(]+$/, '')}…`
}

/**
 * Numbers inside a label as a person reads them (LANG-4): a figure with more than four decimal places is shown to one
 * ("NYCW 865.7438474 lb CO2/MWh" reads "NYCW 865.7 lb CO2/MWh"); everything else is left as written.
 */
export function tidyNumbers(text: string): string {
  return text.replace(/(?<![\d.])(\d+)\.(\d{5,})(?![\d.])/g, (_, whole: string, frac: string) => Number(`${whole}.${frac}`).toLocaleString('en-US', { maximumFractionDigits: 1 }))
}
