/**
 * Boxes whose areas are their weights (squarified: Bruls, Huizing and van Wijk 2000): the rows are filled along the shorter
 * side for as long as the boxes get squarer. Browser-safe, pure. The areas add up to the whole, and no two overlap.
 */
export interface Box { x: number; y: number; w: number; h: number }

export function squarify(values: number[], at: Box): Box[] {
  const total = values.reduce((n, v) => n + v, 0)
  if (!(total > 0) || !(at.w > 0) || !(at.h > 0)) return values.map(() => ({ x: at.x, y: at.y, w: 0, h: 0 }))
  const scale = (at.w * at.h) / total
  const order = values.map((v, i) => ({ i, a: v * scale })).sort((a, b) => b.a - a.a || a.i - b.i)
  const out: Box[] = new Array(values.length)
  let { x, y, w, h } = at, n = 0
  while (n < order.length) {
    const side = Math.min(w, h)
    const worst = (row: number[]) => { const s = row.reduce((p, a) => p + a, 0); return Math.max(...row.map((a) => Math.max((side * side * a) / (s * s), (s * s) / (side * side * a)))) }
    const row = [order[n]]
    while (n + row.length < order.length) {
      const next = order[n + row.length]
      if (next.a > 0 && worst([...row, next].map((r) => r.a)) <= worst(row.map((r) => r.a))) row.push(next); else break
    }
    const sum = row.reduce((p, r) => p + r.a, 0), deep = side > 0 ? sum / side : 0
    let at2 = w >= h ? y : x
    for (const r of row) {
      const long = deep > 0 ? r.a / deep : 0
      out[r.i] = w >= h ? { x, y: at2, w: deep, h: long } : { x: at2, y, w: long, h: deep }
      at2 += long
    }
    if (w >= h) { x += deep; w -= deep } else { y += deep; h -= deep }
    n += row.length
  }
  return out
}
