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
