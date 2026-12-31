// Flat patterns for laser cutting / CNC / printing templates: fin outlines and ring profiles as DXF or SVG (millimetres).

const MM = 1000

/**
 * items: [{ name, outline?: [[x,y]...] (metres, closed polygon), circles?: [{r}] (metres, concentric) }]
 * Lays the items out left to right with a gap and returns { shapes, width, height } in mm (origin at the lower left).
 */
export function layout(items, gap = 10) {
  let x = 0
  let height = 0
  const shapes = []
  for (const it of items) {
    if (it.outline) {
      const xs = it.outline.map((p) => p[0] * MM), ys = it.outline.map((p) => p[1] * MM)
      const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0
      shapes.push({ name: it.name, poly: it.outline.map(([a, b]) => [a * MM - x0 + x, b * MM - y0]), at: [x, 0], w, h })
      x += w + gap; height = Math.max(height, h)
    } else if (it.circles?.length) {
      const R = Math.max(...it.circles.map((c) => c.r)) * MM
      shapes.push({ name: it.name, circles: it.circles.map((c) => ({ r: c.r * MM, cx: x + R, cy: R })), at: [x, 0], w: 2 * R, h: 2 * R })
      x += 2 * R + gap; height = Math.max(height, 2 * R)
    }
  }
  return { shapes, width: Math.max(0, x - gap), height }
}

const pointsOf = (s) => s.poly

export function writeDxf(items) {
  const { shapes } = layout(items)
  const layers = [...new Set(shapes.map((s) => s.name.replace(/[^A-Za-z0-9_$-]/g, '_').slice(0, 31) || '0'))]
  const out = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', '4', '9', '$MEASUREMENT', '70', '1', '0', 'ENDSEC']
  out.push('0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', String(layers.length))
  for (const l of layers) out.push('0', 'LAYER', '2', l, '70', '0', '62', '7', '6', 'CONTINUOUS')
  out.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES')
  for (const s of shapes) {
    const layer = s.name.replace(/[^A-Za-z0-9_$-]/g, '_').slice(0, 31) || '0'
    if (s.poly) {
      const p = pointsOf(s)
      for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; out.push('0', 'LINE', '8', layer, '10', a[0].toFixed(4), '20', a[1].toFixed(4), '30', '0', '11', b[0].toFixed(4), '21', b[1].toFixed(4), '31', '0') }
    } else for (const c of s.circles) out.push('0', 'CIRCLE', '8', layer, '10', c.cx.toFixed(4), '20', c.cy.toFixed(4), '30', '0', '40', c.r.toFixed(4))
    out.push('0', 'TEXT', '8', layer, '10', (s.at[0]).toFixed(4), '20', (-5).toFixed(4), '30', '0', '40', '2.5', '1', s.name.replace(/[^\x20-\x7e]/g, '?'))
  }
  out.push('0', 'ENDSEC', '0', 'EOF')
  return out.join('\r\n') + '\r\n'
}

export function writeSvg(items) {
  const { shapes, width, height } = layout(items)
  const pad = 8
  const parts = []
  for (const s of shapes) {
    const esc = s.name.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c])
    if (s.poly) {
      const p = pointsOf(s)
      parts.push(`<path id="${esc}" d="M ${p.map(([a, b]) => `${a.toFixed(3)} ${(height - b).toFixed(3)}`).join(' L ')} Z"><title>${esc}</title></path>`)
    } else for (const c of s.circles) parts.push(`<circle cx="${c.cx.toFixed(3)}" cy="${(height - c.cy).toFixed(3)}" r="${c.r.toFixed(3)}"><title>${esc}</title></circle>`)
    parts.push(`<text x="${s.at[0].toFixed(3)}" y="${(height + 5).toFixed(3)}" font-size="2.5" fill="#444" stroke="none" font-family="sans-serif">${esc}</text>`)
  }
  const w = (width + 2 * pad).toFixed(3), h = (height + 2 * pad + 6).toFixed(3)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="${-pad} ${-pad} ${w} ${h}">\n<g fill="none" stroke="#000" stroke-width="0.2">\n${parts.join('\n')}\n</g>\n</svg>\n`
}
