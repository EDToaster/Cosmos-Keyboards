import { draw, drawCircle, type Solid } from 'replicad'
import type { Cuttleform, Geometry } from '../config'
import Trsf, { Vector } from '../modeling/transformation'
import { wallBezier } from './rounded'

const FOOT_CLEARANCE = 0.15
const MIN_FOOT_FLOOR = 0.8
const FOOT_BOSS_WALL = 1.8
const ART_DEPTH = 0.6

type Pt2 = [number, number]

function basisForUp(up: Vector): { x: Vector; y: Vector; z: Vector } {
  const z = up.clone().normalize()
  const ref = Math.abs(z.x) < 0.9 ? new Vector(1, 0, 0) : new Vector(0, 1, 0)
  const x = ref.sub(z.clone().multiplyScalar(ref.dot(z))).normalize()
  const y = new Vector().crossVectors(z, x).normalize()
  return { x, y, z }
}

function makeRing(innerRadius: number, outerRadius: number, height: number): Solid {
  const outer = drawCircle(outerRadius).sketchOnPlane('XY').extrude(height) as Solid
  if (innerRadius <= 0) return outer
  const inner = drawCircle(innerRadius).sketchOnPlane('XY').extrude(height + 0.2).translateZ(-0.1) as Solid
  return outer.cut(inner) as Solid
}

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pointInPolygon(pt: Pt2, poly: Pt2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    const intersect = (yi > pt[1]) !== (yj > pt[1])
      && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-12) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function distToSegment(pt: Pt2, a: Pt2, b: Pt2): { dist: number; closest: Pt2 } {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lenSq = dx * dx + dy * dy
  let t = lenSq > 1e-12 ? ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / lenSq : 0
  t = Math.max(0, Math.min(1, t))
  const cx = a[0] + t * dx
  const cy = a[1] + t * dy
  return { dist: Math.hypot(pt[0] - cx, pt[1] - cy), closest: [cx, cy] }
}

function distToBoundary(pt: Pt2, poly: Pt2[]): number {
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const d = distToSegment(pt, poly[i], poly[(i + 1) % poly.length]).dist
    if (d < best) best = d
  }
  return best
}

/** Sutherland-Hodgman clip of convex polygon `poly` against half-plane `nx*x + ny*y <= d`. */
function clipHalfPlane(poly: Pt2[], nx: number, ny: number, d: number): Pt2[] {
  if (poly.length < 3) return []
  const out: Pt2[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const da = nx * a[0] + ny * a[1] - d
    const db = nx * b[0] + ny * b[1] - d
    if (da <= 0) {
      out.push(a)
      if (db > 0) {
        const t = da / (da - db)
        out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
      }
    } else if (db <= 0) {
      const t = da / (da - db)
      out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
    }
  }
  return out
}

function polyAreaAndCentroid(poly: Pt2[]): { area: number; centroid: Pt2 } {
  let a2 = 0
  let cx = 0
  let cy = 0
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i]
    const [x1, y1] = poly[(i + 1) % poly.length]
    const cross = x0 * y1 - x1 * y0
    a2 += cross
    cx += (x0 + x1) * cross
    cy += (y0 + y1) * cross
  }
  const area = Math.abs(a2) * 0.5
  if (Math.abs(a2) < 1e-9) return { area: 0, centroid: poly[0] || [0, 0] }
  return { area, centroid: [cx / (3 * a2), cy / (3 * a2)] }
}

/** Ensure counter-clockwise winding and remove near-duplicate vertices. */
function cleanConvexPoly(poly: Pt2[], minEdge = 0.25): Pt2[] {
  if (poly.length < 3) return []
  const dedup: Pt2[] = []
  for (const p of poly) {
    const prev = dedup[dedup.length - 1]
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > minEdge) dedup.push(p)
  }
  if (
    dedup.length >= 2
    && Math.hypot(dedup[0][0] - dedup[dedup.length - 1][0], dedup[0][1] - dedup[dedup.length - 1][1]) <= minEdge
  ) {
    dedup.pop()
  }
  if (dedup.length < 3) return []
  let signed = 0
  for (let i = 0; i < dedup.length; i++) {
    const [x0, y0] = dedup[i]
    const [x1, y1] = dedup[(i + 1) % dedup.length]
    signed += x0 * y1 - x1 * y0
  }
  if (signed < 0) dedup.reverse()
  return dedup
}

/** Inset a CCW convex polygon inward by `inset` along every edge normal. */
function insetConvexPoly(poly: Pt2[], inset: number): Pt2[] {
  let cur = poly
  for (let i = 0; i < poly.length && cur.length >= 3; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const ex = b[0] - a[0]
    const ey = b[1] - a[1]
    const len = Math.hypot(ex, ey)
    if (len < 1e-6) continue
    const nx = ey / len
    const ny = -ex / len
    const d = nx * a[0] + ny * a[1] - inset
    cur = clipHalfPlane(cur, nx, ny, d)
  }
  return cleanConvexPoly(cur)
}

/** Minimum distance from polygon centroid to any edge (approx inscribed radius). */
function minInradius(poly: Pt2[]): number {
  const { centroid } = polyAreaAndCentroid(poly)
  let best = Infinity
  for (let i = 0; i < poly.length; i++) {
    const d = distToSegment(centroid, poly[i], poly[(i + 1) % poly.length]).dist
    if (d < best) best = d
  }
  return best
}

/** Build a smooth organic rounded 2D Replicad solid from a CCW convex polygon using quadratic Bezier corner fillets. */
function roundedOrganicCellSolid(poly: Pt2[], filletRadius: number, extrudeHeight: number): Solid | null {
  const clean = cleanConvexPoly(poly, 0.35)
  const n = clean.length
  if (n < 3) return null

  const starts: Pt2[] = []
  const ends: Pt2[] = []
  for (let i = 0; i < n; i++) {
    const prev = clean[(i - 1 + n) % n]
    const curr = clean[i]
    const next = clean[(i + 1) % n]
    const dPrev = Math.hypot(curr[0] - prev[0], curr[1] - prev[1])
    const dNext = Math.hypot(next[0] - curr[0], next[1] - curr[1])
    if (dPrev < 0.7 || dNext < 0.7) return null
    const r = Math.min(filletRadius, dPrev * 0.45, dNext * 0.45)
    starts.push([curr[0] + ((prev[0] - curr[0]) / dPrev) * r, curr[1] + ((prev[1] - curr[1]) / dPrev) * r])
    ends.push([curr[0] + ((next[0] - curr[0]) / dNext) * r, curr[1] + ((next[1] - curr[1]) / dNext) * r])
  }

  let pen = draw(ends[n - 1])
  for (let i = 0; i < n; i++) {
    const prevEnd = ends[(i - 1 + n) % n]
    const segLen = Math.hypot(starts[i][0] - prevEnd[0], starts[i][1] - prevEnd[1])
    if (segLen > 0.05) pen = pen.lineTo(starts[i])
    pen = pen.quadraticBezierCurveTo(ends[i], clean[i])
  }
  return pen.close().sketchOnPlane('XY').extrude(extrudeHeight) as Solid
}

/** Bowyer-Watson 2D Delaunay triangulation returning index triples [i, j, k]. */
function delaunayTriangulate(pts: Pt2[]): [number, number, number][] {
  if (pts.length < 3) return []
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of pts) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  const dx = maxX - minX
  const dy = maxY - minY
  const dMax = Math.max(dx, dy, 1) * 10
  const mx = (minX + maxX) * 0.5
  const my = (minY + maxY) * 0.5

  const all: Pt2[] = [
    ...pts,
    [mx - 2 * dMax, my - dMax],
    [mx, my + 2 * dMax],
    [mx + 2 * dMax, my - dMax],
  ]
  const n = pts.length

  const inCircumcircle = (p: Pt2, a: Pt2, b: Pt2, c: Pt2): boolean => {
    const ax = a[0] - p[0], ay = a[1] - p[1]
    const bx = b[0] - p[0], by = b[1] - p[1]
    const cx = c[0] - p[0], cy = c[1] - p[1]
    const det = (ax * ax + ay * ay) * (bx * cy - by * cx)
      - (bx * bx + by * by) * (ax * cy - ay * cx)
      + (cx * cx + cy * cy) * (ax * by - ay * bx)
    const orient = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    return orient > 0 ? det > 1e-7 : det < -1e-7
  }

  let tris: [number, number, number][] = [[n, n + 1, n + 2]]
  for (let i = 0; i < n; i++) {
    const p = all[i]
    const bad: [number, number, number][] = []
    const good: [number, number, number][] = []
    for (const tri of tris) {
      if (inCircumcircle(p, all[tri[0]], all[tri[1]], all[tri[2]])) bad.push(tri)
      else good.push(tri)
    }

    const edgeCounts = new Map<string, [number, number, number]>()
    const addEdge = (u: number, v: number) => {
      const key = u < v ? `${u},${v}` : `${v},${u}`
      const cur = edgeCounts.get(key)
      if (cur) cur[2]++
      else edgeCounts.set(key, [u, v, 1])
    }
    for (const [a, b, c] of bad) {
      addEdge(a, b)
      addEdge(b, c)
      addEdge(c, a)
    }
    for (const [u, v, count] of edgeCounts.values()) {
      if (count === 1) good.push([u, v, i])
    }
    tris = good
  }

  return tris.filter(([a, b, c]) => a < n && b < n && c < n)
}

interface KeepoutCircle {
  x: number
  y: number
  r: number
}

function collectPlateLayout(c: Cuttleform, geo: Geometry, basisX: Vector, basisY: Vector, rimWidth: number) {
  const walls = geo.allWallCriticalPoints()
  const boundary: Pt2[] = walls.map(w => {
    const p = w.bo.origin()
    return [p.dot(basisX), p.dot(basisY)]
  })

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [x, y] of boundary) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }

  const keepouts: KeepoutCircle[] = []
  for (const s of geo.screwPositions || []) {
    const p = s.origin()
    keepouts.push({ x: p.dot(basisX), y: p.dot(basisY), r: 6.2 })
  }
  const footPadR = (c.plate?.footDiameter || 0) / 2 + FOOT_CLEARANCE + 2.8
  for (const f of geo.footPositions || []) {
    keepouts.push({ x: f.dot(basisX), y: f.dot(basisY), r: footPadR })
  }

  const boundaryKeepouts: KeepoutCircle[] = []
  const stepDist = 4.5
  for (let i = 0; i < boundary.length; i++) {
    const a = boundary[i]
    const b = boundary[(i + 1) % boundary.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const steps = Math.max(1, Math.ceil(len / stepDist))
    for (let k = 0; k < steps; k++) {
      const t = k / steps
      boundaryKeepouts.push({ x: a[0] + t * (b[0] - a[0]), y: a[1] + t * (b[1] - a[1]), r: rimWidth })
    }
  }

  const isInsideSafe = (pt: Pt2, pad = 2.0): boolean => {
    if (!pointInPolygon(pt, boundary)) return false
    if (distToBoundary(pt, boundary) < rimWidth + pad) return false
    for (const k of keepouts) {
      if (Math.hypot(pt[0] - k.x, pt[1] - k.y) < k.r + pad) return false
    }
    return true
  }

  return { boundary, minX, maxX, minY, maxY, keepouts, boundaryKeepouts, isInsideSafe }
}

/**
 * Large-window boss-to-boss structural truss bottom plate (topology-optimized rib frame).
 * Connects perimeter corners/bosses through 1–3 interior load hubs via Delaunay triangulation,
 * producing bold open triangular/trapezoidal windows with generous organic fillets.
 */
function buildTrussPlateCutters(
  c: Cuttleform,
  geo: Geometry,
  basisX: Vector,
  basisY: Vector,
  plateBottomZ: number,
): Solid[] {
  const opt = c.plate?.cutout
  if (!opt || opt.type !== 'truss') return []

  const nodeSpacing = opt.cellSize ?? 44
  const ribWidth = opt.ribWidth ?? 3.8
  const rimWidth = opt.rimWidth ?? 5.5
  const filletRadius = opt.filletRadius ?? 6.5

  const { boundary, minX, maxX, minY, maxY, keepouts, boundaryKeepouts, isInsideSafe } = collectPlateLayout(
    c,
    geo,
    basisX,
    basisY,
    rimWidth,
  )
  if (boundary.length < 3) return []

  // 1. Sample interior safe points to determine plate area & place k-means structural hubs
  const interiorSamples: Pt2[] = []
  for (let y = minY + rimWidth; y <= maxY - rimWidth; y += 5) {
    for (let x = minX + rimWidth; x <= maxX - rimWidth; x += 5) {
      const p: Pt2 = [x, y]
      if (isInsideSafe(p, 4.0)) interiorSamples.push(p)
    }
  }
  if (interiorSamples.length === 0) return []

  const plateArea = polyAreaAndCentroid(boundary).area
  const numHubs = opt.hubs ?? Math.max(1, Math.min(3, Math.round(plateArea / 4600)))

  // Farthest-point seeding + 8 iterations of deterministic k-means for centered structural hubs
  const hubs: Pt2[] = []
  let avgX = 0, avgY = 0
  for (const [x, y] of interiorSamples) {
    avgX += x
    avgY += y
  }
  avgX /= interiorSamples.length
  avgY /= interiorSamples.length
  // Pick sample nearest centroid for hub 0
  let first = interiorSamples[0]
  let bestD = Infinity
  for (const p of interiorSamples) {
    const d = Math.hypot(p[0] - avgX, p[1] - avgY)
    if (d < bestD) {
      bestD = d
      first = p
    }
  }
  hubs.push([...first])
  while (hubs.length < numHubs) {
    let farthest = interiorSamples[0]
    let maxMinD = -1
    for (const p of interiorSamples) {
      const d = Math.min(...hubs.map(h => Math.hypot(p[0] - h[0], p[1] - h[1])))
      if (d > maxMinD) {
        maxMinD = d
        farthest = p
      }
    }
    hubs.push([...farthest])
  }
  for (let iter = 0; iter < 8; iter++) {
    const sums = hubs.map(() => [0, 0, 0])
    for (const p of interiorSamples) {
      let bestK = 0, bestDist = Infinity
      for (let k = 0; k < hubs.length; k++) {
        const d = Math.hypot(p[0] - hubs[k][0], p[1] - hubs[k][1])
        if (d < bestDist) {
          bestDist = d
          bestK = k
        }
      }
      sums[bestK][0] += p[0]
      sums[bestK][1] += p[1]
      sums[bestK][2]++
    }
    for (let k = 0; k < hubs.length; k++) {
      if (sums[k][2] > 0) {
        const cand: Pt2 = [sums[k][0] / sums[k][2], sums[k][1] / sums[k][2]]
        if (isInsideSafe(cand, 2.0)) hubs[k] = cand
      }
    }
  }

  // 2. Build perimeter truss anchor nodes spaced evenly along the perimeter, snapped to bosses/feet
  const perimPts: Pt2[] = []
  let accum = 0
  let totalPerim = 0
  for (let i = 0; i < boundary.length; i++) {
    const a = boundary[i]
    const b = boundary[(i + 1) % boundary.length]
    totalPerim += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  const perimNodeCount = Math.max(6, Math.round(totalPerim / nodeSpacing))
  const exactStep = totalPerim / perimNodeCount

  let nextTarget = 0
  for (let i = 0; i < boundary.length; i++) {
    const a = boundary[i]
    const b = boundary[(i + 1) % boundary.length]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    while (nextTarget <= accum + len - 1e-6 && perimPts.length < perimNodeCount) {
      const t = len > 1e-6 ? (nextTarget - accum) / len : 0
      const pt: Pt2 = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
      perimPts.push(pt)
      nextTarget += exactStep
    }
    accum += len
  }

  // Gently pull perimeter nodes toward nearby screw/foot bosses so load-bearing struts converge on bosses
  const nodes: Pt2[] = perimPts.map(p => {
    let closestK: KeepoutCircle | null = null
    let minD = nodeSpacing * 0.42
    for (const k of keepouts) {
      const d = Math.hypot(p[0] - k.x, p[1] - k.y)
      if (d < minD) {
        minD = d
        closestK = k
      }
    }
    return closestK ? [closestK.x, closestK.y] as Pt2 : p
  })

  // Deduplicate nodes closer than 16 mm
  const uniqueNodes: Pt2[] = []
  for (const p of [...nodes, ...hubs]) {
    if (!uniqueNodes.some(u => Math.hypot(u[0] - p[0], u[1] - p[1]) < 16)) {
      uniqueNodes.push(p)
    }
  }

  // 3. Delaunay triangulation -> clean large structural truss windows
  const tris = delaunayTriangulate(uniqueNodes)
  const cutHeight = c.plateThickness + 0.6
  const basisZ = new Vector().crossVectors(basisX, basisY).normalize()
  const origin = basisZ.clone().multiplyScalar(plateBottomZ - 0.3)
  const trsf = new Trsf().coordSystemChange(origin, basisX, basisZ)

  const cutters: Solid[] = []
  for (const [ia, ib, ic] of tris) {
    const rawTri = cleanConvexPoly([uniqueNodes[ia], uniqueNodes[ib], uniqueNodes[ic]])
    if (rawTri.length < 3) continue
    const { area: triArea, centroid } = polyAreaAndCentroid(rawTri)
    if (triArea < 120 || !pointInPolygon(centroid, boundary)) continue

    // Inset triangle edges by half ribWidth to create solid structural truss struts
    let cell = insetConvexPoly(rawTri, ribWidth * 0.5)
    if (cell.length < 3) continue

    // Clip against screw bosses & recessed foot pads
    const cCenter = polyAreaAndCentroid(cell).centroid
    for (const k of keepouts) {
      const dx = k.x - cCenter[0]
      const dy = k.y - cCenter[1]
      const dist = Math.hypot(dx, dy)
      if (dist < 1e-4) continue
      const nx = dx / dist
      const ny = dy / dist
      const d = nx * k.x + ny * k.y - (k.r + ribWidth * 0.15)
      cell = clipHalfPlane(cell, nx, ny, d)
      if (cell.length < 3) break
    }
    if (cell.length < 3) continue

    // Clip against sampled concave perimeter rim
    for (const bk of boundaryKeepouts) {
      const dx = bk.x - cCenter[0]
      const dy = bk.y - cCenter[1]
      const dist = Math.hypot(dx, dy)
      if (dist < 1e-4 || dist > nodeSpacing * 1.4) continue
      const nx = dx / dist
      const ny = dy / dist
      const d = nx * bk.x + ny * bk.y - bk.r
      cell = clipHalfPlane(cell, nx, ny, d)
      if (cell.length < 3) break
    }

    cell = cleanConvexPoly(cell, 0.5)
    if (cell.length < 3) continue
    const { area } = polyAreaAndCentroid(cell)
    if (area < 55 || minInradius(cell) < 2.8) continue

    // Extra concave-boundary safety check
    if (!cell.every(v => pointInPolygon(v, boundary) && distToBoundary(v, boundary) >= rimWidth - 0.8)) {
      cell = insetConvexPoly(cell, 1.0)
      if (cell.length < 3 || polyAreaAndCentroid(cell).area < 55 || minInradius(cell) < 2.6) continue
    }

    const solid = roundedOrganicCellSolid(cell, filletRadius, cutHeight)
    if (solid) cutters.push(trsf.transform(solid))
  }

  return cutters
}

function buildVoronoiPlateCutters(
  c: Cuttleform,
  geo: Geometry,
  basisX: Vector,
  basisY: Vector,
  plateBottomZ: number,
): Solid[] {
  const opt = c.plate?.cutout
  if (!opt || opt.type !== 'voronoi') return []

  const cellSize = opt.cellSize ?? 22
  const ribWidth = opt.ribWidth ?? 3.2
  const rimWidth = opt.rimWidth ?? 5.5
  const filletRadius = opt.filletRadius ?? 3.6
  const rng = mulberry32(opt.seed ?? 42)

  const { boundary, minX, maxX, minY, maxY, keepouts, boundaryKeepouts, isInsideSafe } = collectPlateLayout(
    c,
    geo,
    basisX,
    basisY,
    rimWidth,
  )
  if (boundary.length < 3) return []

  let seeds: Pt2[] = []
  const rowDy = cellSize * Math.sqrt(3) * 0.5
  let rowIdx = 0
  for (let y = minY + rimWidth; y <= maxY - rimWidth; y += rowDy) {
    const xOff = (rowIdx++ % 2) * (cellSize * 0.5)
    for (let x = minX + rimWidth + xOff; x <= maxX - rimWidth; x += cellSize) {
      const candidate: Pt2 = [
        x + (rng() - 0.5) * cellSize * 0.36,
        y + (rng() - 0.5) * rowDy * 0.36,
      ]
      if (isInsideSafe(candidate, 1.5)) seeds.push(candidate)
    }
  }
  if (seeds.length === 0) return []

  const bboxPoly: Pt2[] = [
    [minX - 10, minY - 10],
    [maxX + 10, minY - 10],
    [maxX + 10, maxY + 10],
    [minX - 10, maxY + 10],
  ]

  const computeCell = (idx: number, pts: Pt2[], applyInset: boolean): Pt2[] => {
    const [sx, sy] = pts[idx]
    let poly = bboxPoly

    for (let j = 0; j < pts.length; j++) {
      if (j === idx) continue
      const [ox, oy] = pts[j]
      const dx = ox - sx
      const dy = oy - sy
      const dist = Math.hypot(dx, dy)
      if (dist < 1e-4) continue
      const nx = dx / dist
      const ny = dy / dist
      const mx = (sx + ox) * 0.5
      const my = (sy + oy) * 0.5
      const d = nx * mx + ny * my - (applyInset ? ribWidth * 0.5 : 0)
      poly = clipHalfPlane(poly, nx, ny, d)
      if (poly.length < 3) return []
    }

    for (const k of keepouts) {
      const dx = k.x - sx
      const dy = k.y - sy
      const dist = Math.hypot(dx, dy)
      if (dist < 1e-4 || dist > cellSize * 2.2) continue
      const nx = dx / dist
      const ny = dy / dist
      const clearance = k.r + (applyInset ? ribWidth * 0.2 : 0)
      const d = nx * k.x + ny * k.y - clearance
      poly = clipHalfPlane(poly, nx, ny, d)
      if (poly.length < 3) return []
    }

    for (const bk of boundaryKeepouts) {
      const dx = bk.x - sx
      const dy = bk.y - sy
      const dist = Math.hypot(dx, dy)
      if (dist < 1e-4 || dist > cellSize * 1.8) continue
      const nx = dx / dist
      const ny = dy / dist
      const d = nx * bk.x + ny * bk.y - bk.r
      poly = clipHalfPlane(poly, nx, ny, d)
      if (poly.length < 3) return []
    }

    return cleanConvexPoly(poly)
  }

  for (let iter = 0; iter < 4; iter++) {
    const nextSeeds: Pt2[] = []
    for (let i = 0; i < seeds.length; i++) {
      const cell = computeCell(i, seeds, false)
      const { area, centroid } = polyAreaAndCentroid(cell)
      if (area > 25 && isInsideSafe(centroid, 0.5)) {
        nextSeeds.push(centroid)
      } else {
        nextSeeds.push(seeds[i])
      }
    }
    seeds = nextSeeds
  }

  const cutHeight = c.plateThickness + 0.6
  const basisZ = new Vector().crossVectors(basisX, basisY).normalize()
  const origin = basisZ.clone().multiplyScalar(plateBottomZ - 0.3)
  const trsf = new Trsf().coordSystemChange(origin, basisX, basisZ)

  const cutters: Solid[] = []
  for (let i = 0; i < seeds.length; i++) {
    const rawCell = computeCell(i, seeds, true)
    const { area } = polyAreaAndCentroid(rawCell)
    if (area < 36) continue

    if (!rawCell.every(v => pointInPolygon(v, boundary) && distToBoundary(v, boundary) >= rimWidth - 0.6)) {
      const tightened = insetConvexPoly(rawCell, 0.8)
      if (polyAreaAndCentroid(tightened).area < 36) continue
      const solid = roundedOrganicCellSolid(tightened, filletRadius, cutHeight)
      if (solid) cutters.push(trsf.transform(solid))
      continue
    }

    const solid = roundedOrganicCellSolid(rawCell, filletRadius, cutHeight)
    if (solid) cutters.push(trsf.transform(solid))
  }

  return cutters
}

export async function processPlate(c: Cuttleform, geo: Geometry, model: Solid): Promise<Solid> {
  if (!c.plate) return model

  const isTilt = c.shell.type === 'tilt'
  const up = isTilt ? new Vector(0, 0, 1) : geo.worldZ
  const plateTopZ = isTilt ? geo.floorZ : geo.bottomZ
  const plateBottomZ = plateTopZ - c.plateThickness
  const { x: basisX, y: basisY, z: basisZ } = basisForUp(up)

  let result = model

  // 1. Recessed rubber-foot pockets.
  // If requested footHeight exceeds (plateThickness - MIN_FOOT_FLOOR), automatically add a localized
  // internal boss pad on the interior (+Z) face above each foot so the full recess depth is preserved
  // with a solid 0.8 mm floor without thickening the rest of the plate.
  const footDepth = Math.max(0, c.plate.footHeight || 0)
  const footRadius = (c.plate.footDiameter || 0) / 2 + FOOT_CLEARANCE
  const feet = geo.footPositions || []
  if (footDepth > 0.05 && c.plate.footDiameter > 0 && feet.length > 0) {
    const extraBossHeight = Math.max(0, footDepth + MIN_FOOT_FLOOR - c.plateThickness)
    const bossRadius = footRadius + FOOT_BOSS_WALL
    const bossCyl = extraBossHeight > 0.05
      ? drawCircle(bossRadius).sketchOnPlane('XY').extrude(extraBossHeight + 0.2) as Solid
      : null
    const cutCyl = drawCircle(footRadius).sketchOnPlane('XY').extrude(footDepth + 0.1) as Solid

    for (const pos of feet) {
      try {
        if (bossCyl) {
          const bossOrigin = pos.clone().addScaledVector(basisZ, plateTopZ - pos.dot(basisZ) - 0.2)
          const bossTrsf = new Trsf().coordSystemChange(bossOrigin, basisX, basisZ)
          result = result.fuse(bossTrsf.transform(bossCyl.clone())) as Solid
        }
        const cutOrigin = pos.clone().addScaledVector(basisZ, plateBottomZ - pos.dot(basisZ) - 0.1)
        const cutTrsf = new Trsf().coordSystemChange(cutOrigin, basisX, basisZ)
        result = result.cut(cutTrsf.transform(cutCyl.clone())) as Solid
      } catch (e) {
        console.warn('Skipping foot recess cut:', e)
      }
    }
  }

  // 2. Organic stress-optimized / filament-saving plate cutouts ('truss' or 'voronoi').
  if (c.plate.cutout) {
    const cutters = c.plate.cutout.type === 'truss'
      ? buildTrussPlateCutters(c, geo, basisX, basisY, plateBottomZ)
      : buildVoronoiPlateCutters(c, geo, basisX, basisY, plateBottomZ)
    for (const cutter of cutters) {
      try {
        result = result.cut(cutter) as Solid
      } catch (e) {
        console.warn('Skipping plate cutout cell:', e)
      }
    }
  }

  // 3. Optional decorative engraving on the underside of the plate (skipped if cutout already opens center).
  const artDepth = Math.min(ART_DEPTH, Math.max(0, c.plateThickness - 1.0))
  if (c.plate.art && !c.plate.cutout && artDepth > 0.1 && geo.plateArtOrigin) {
    try {
      const center = geo.plateArtOrigin.clone()
      const artOrigin = center.addScaledVector(basisZ, plateBottomZ - center.dot(basisZ) - 0.1)
      const trsf = new Trsf().coordSystemChange(artOrigin, basisX, basisZ)
      const cutHeight = artDepth + 0.1

      const shapes: Solid[] = []
      if (c.plate.art === 'circle') {
        shapes.push(
          makeRing(16, 18, cutHeight),
          makeRing(10, 12, cutHeight),
          makeRing(0, 5, cutHeight),
        )
      } else if (c.plate.art === 'cosmos') {
        shapes.push(
          makeRing(16.5, 18, cutHeight),
          makeRing(7.5, 9.5, cutHeight),
          makeRing(0, 3.5, cutHeight),
        )
        for (let i = 0; i < 4; i++) {
          const angle = (i * Math.PI) / 2 + Math.PI / 4
          const sat = drawCircle(2.2)
            .sketchOnPlane('XY')
            .extrude(cutHeight)
            .translate(Math.cos(angle) * 17.25, Math.sin(angle) * 17.25, 0) as Solid
          shapes.push(sat)
        }
      }

      for (const shape of shapes) {
        result = result.cut(trsf.transform(shape)) as Solid
      }
    } catch (e) {
      console.warn('Skipping plate art engraving:', e)
    }
  }

  return result
}

interface WallSample {
  s: number
  po: Vector
  pi: Vector
  pm: Vector
  tangent: Vector
  normal: Vector
  hMo: number
  safe: boolean
}

function evalCubic(p0: Vector, p1: Vector, p2: Vector, p3: Vector, t: number): Vector {
  const u = 1 - t
  return new Vector(
    u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    u * u * u * p0.z + 3 * u * u * t * p1.z + 3 * u * t * t * p2.z + t * t * t * p3.z,
  )
}

function clipToTopEnvelope(poly: Pt2[], topPts: Pt2[]): Pt2[] {
  if (poly.length < 3) return []
  const uLo = Math.min(...poly.map(p => p[0])) - 1.5
  const uHi = Math.max(...poly.map(p => p[0])) + 1.5
  let cur = poly
  for (let k = 0; k < topPts.length - 1 && cur.length >= 3; k++) {
    const a = topPts[k]
    const b = topPts[k + 1]
    if (b[0] < uLo || a[0] > uHi) continue
    const ex = b[0] - a[0]
    const ey = b[1] - a[1]
    const len = Math.hypot(ex, ey)
    if (len < 1e-6) continue
    const nx = -ey / len
    const ny = ex / len
    cur = clipHalfPlane(cur, nx, ny, nx * a[0] + ny * a[1])
  }
  return cleanConvexPoly(cur, 0.35)
}

/**
 * Carve support-free cutouts ('louvers', 'truss', 'arches', 'slots', or 'voronoi') into the
 * curved vertical outer walls of the main body.
 * Automatically preserves continuous solid top & bottom rails, sharp corner pillars,
 * M3 screw insert pillars, USB-C connector zones, low front edges, and tight concave corners.
 */
export function processWalls(c: Cuttleform, geo: Geometry, wallsSolid: Solid): Solid {
  const opt = c.wallCutout
  if (!opt) return wallsSolid
  if (c.shell.type === 'stilts') return wallsSolid

  const style = opt.type
  const topRail = opt.topRail ?? 1.6
  const bottomRail = opt.bottomRail ?? 2.8

  const wallPts = geo.allWallCriticalPoints()
  const n = wallPts.length
  if (n < 3) return wallsSolid

  const up = geo.worldZ.clone().normalize()
  const bottomZ = geo.bottomZ

  // 1. Sample exact outer & inner curved perimeter every ~1.5 mm
  const rawSamples: { po: Vector; pi: Vector; hMo: number }[] = []
  for (let i = 0; i < n; i++) {
    const wa = wallPts[(i - 1 + n) % n]
    const wb = wallPts[i]
    const wc = wallPts[(i + 1) % n]
    const wd = wallPts[(i + 2) % n]

    const segLen = wb.bo.origin().distanceTo(wc.bo.origin())
    const steps = Math.max(2, Math.ceil(segLen / 1.5))

    let boCurve: [Vector, Vector, Vector, Vector]
    let biCurve: [Vector, Vector, Vector, Vector]
    if (c.rounded.side) {
      const cBo = wallBezier(c, wa.bo, wb.bo, wc.bo, wd.bo, wb, wc, up, bottomZ)
      const cBi = wallBezier(c, wa.bi, wb.bi, wc.bi, wd.bi, wb, wc, up, bottomZ)
      boCurve = [cBo[0].origin(), cBo[1].origin(), cBo[2].origin(), cBo[3].origin()]
      biCurve = [cBi[0].origin(), cBi[1].origin(), cBi[2].origin(), cBi[3].origin()]
    } else {
      const a0 = wb.bo.origin(), a3 = wc.bo.origin()
      const b0 = wb.bi.origin(), b3 = wc.bi.origin()
      boCurve = [a0, a0.clone().lerp(a3, 1 / 3), a0.clone().lerp(a3, 2 / 3), a3]
      biCurve = [b0, b0.clone().lerp(b3, 1 / 3), b0.clone().lerp(b3, 2 / 3), b3]
    }

    const hMo0 = wb.mo.origin().dot(up) - bottomZ
    const hMo1 = wc.mo.origin().dot(up) - bottomZ

    for (let k = 0; k < steps; k++) {
      const t = k / steps
      rawSamples.push({
        po: evalCubic(boCurve[0], boCurve[1], boCurve[2], boCurve[3], t),
        pi: evalCubic(biCurve[0], biCurve[1], biCurve[2], biCurve[3], t),
        hMo: hMo0 + (hMo1 - hMo0) * t,
      })
    }
  }

  const m = rawSamples.length
  if (m < 10) return wallsSolid

  // 2. Compute arc length, tangents, outward normals, and keepout safety flags
  const screws = (geo.screwPositions || []).map(p => p.origin())
  const conn = geo.connectorOrigin?.origin() ?? null

  const samples: WallSample[] = []
  let sAccum = 0
  for (let i = 0; i < m; i++) {
    const cur = rawSamples[i]
    const prev = rawSamples[(i - 1 + m) % m]
    const next = rawSamples[(i + 1) % m]
    if (i > 0) {
      sAccum += cur.po.distanceTo(prev.po)
    }

    const pm = cur.po.clone().add(cur.pi).multiplyScalar(0.5)
    let tan = next.po.clone().sub(prev.po)
    tan.addScaledVector(up, -tan.dot(up))
    if (tan.lengthSq() < 1e-10) tan = new Vector(1, 0, 0)
    else tan.normalize()

    let out = cur.po.clone().sub(cur.pi)
    out.addScaledVector(up, -out.dot(up))
    out.addScaledVector(tan, -out.dot(tan))
    if (out.lengthSq() < 1e-10) {
      out = new Vector().crossVectors(tan, up).normalize()
    } else {
      out.normalize()
    }

    let safe = (cur.hMo - topRail - bottomRail) >= 5.2
    if (safe) {
      for (const sc of screws) {
        if (Math.hypot(pm.x - sc.x, pm.y - sc.y) < 7.2) {
          safe = false
          break
        }
      }
    }
    if (safe && conn && Math.hypot(pm.x - conn.x, pm.y - conn.y) < 11.5) {
      safe = false
    }

    samples.push({ s: sAccum, po: cur.po, pi: cur.pi, pm, tangent: tan, normal: out, hMo: cur.hMo, safe })
  }

  const totalPerim = sAccum + rawSamples[0].po.distanceTo(rawSamples[m - 1].po)

  // Protect sharp corners (>~28 deg turn over ~6 mm) so every corner keeps a clean structural pillar
  for (let i = 0; i < m; i++) {
    if (!samples[i].safe) continue
    const tPrev = samples[(i - 2 + m) % m].tangent
    const tNext = samples[(i + 2) % m].tangent
    if (tPrev.dot(tNext) < 0.88) {
      samples[i].safe = false
    }
  }

  // Protect tight concave folds where opposite walls come within 12.5 mm of each other
  for (let i = 0; i < m; i++) {
    if (!samples[i].safe) continue
    const si = samples[i].s
    const pi = samples[i].pm
    for (let j = 0; j < m; j += 2) {
      const ds = Math.min(Math.abs(samples[j].s - si), totalPerim - Math.abs(samples[j].s - si))
      if (ds < 26) continue
      if (Math.hypot(pi.x - samples[j].pm.x, pi.y - samples[j].pm.y) < 12.5) {
        samples[i].safe = false
        break
      }
    }
  }

  // 3. Extract contiguous safe bays (handling wrap-around at index 0)
  const firstUnsafe = samples.findIndex(x => !x.safe)
  const ordered: WallSample[] = []
  if (firstUnsafe === -1) {
    ordered.push(...samples)
  } else {
    for (let k = 0; k < m; k++) {
      const idx = (firstUnsafe + k) % m
      const base = samples[idx]
      const wrappedS = idx < firstUnsafe ? base.s + totalPerim : base.s
      ordered.push({ ...base, s: wrappedS })
    }
  }

  const bays: WallSample[][] = []
  let curBay: WallSample[] = []
  for (const smp of ordered) {
    if (smp.safe) {
      curBay.push(smp)
    } else if (curBay.length > 0) {
      bays.push(curBay)
      curBay = []
    }
  }
  if (curBay.length > 0) bays.push(curBay)

  const sampleAtS = (bay: WallSample[], u: number): WallSample => {
    let lo = 0, hi = bay.length - 1
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1
      if (bay[mid].s <= u) lo = mid
      else hi = mid
    }
    const a = bay[lo], b = bay[hi]
    const span = b.s - a.s
    const t = span > 1e-6 ? Math.max(0, Math.min(1, (u - a.s) / span)) : 0
    return {
      s: u,
      po: a.po.clone().lerp(b.po, t),
      pi: a.pi.clone().lerp(b.pi, t),
      pm: a.pm.clone().lerp(b.pm, t),
      tangent: a.tangent.clone().lerp(b.tangent, t).normalize(),
      normal: a.normal.clone().lerp(b.normal, t).normalize(),
      hMo: a.hMo + (b.hMo - a.hMo) * t,
      safe: true,
    }
  }

  // 4. Cut cells in each safe bay according to the selected style
  const punchInside = Math.max(4.0, c.wallThickness * 1.4)
  const punchDepth = punchInside + Math.max(5.5, c.wallThickness * 1.9)
  let result = wallsSolid

  const applyCell = (bay: WallSample[], cell: Pt2[], filletR: number, minArea = 14, minInrad = 1.35) => {
    const clean = cleanConvexPoly(cell, 0.35)
    if (clean.length < 3) return
    const { area, centroid } = polyAreaAndCentroid(clean)
    if (area < minArea || minInradius(clean) < minInrad) return

    const uc = centroid[0]
    const smp = sampleAtS(bay, uc)
    if (screws.some(sc => Math.hypot(smp.pm.x - sc.x, smp.pm.y - sc.y) < 7.0)) return
    if (conn && Math.hypot(smp.pm.x - conn.x, smp.pm.y - conn.y) < 11.2) return

    const uSpan = Math.max(...clean.map(p => p[0])) - Math.min(...clean.map(p => p[0]))
    const extraIn = uSpan > 18 ? 1.5 : 0
    const zDir = smp.normal
    const xDir = new Vector().crossVectors(up, zDir).normalize()
    const sign = xDir.dot(smp.tangent) >= 0 ? 1 : -1

    const localPoly = cleanConvexPoly(
      clean.map(([u, v]) => [(u - uc) * sign, v] as Pt2),
      0.35,
    )
    const solid = roundedOrganicCellSolid(localPoly, filletR, punchDepth + extraIn)
    if (!solid) return

    const origin = smp.pm
      .clone()
      .addScaledVector(up, bottomZ - smp.pm.dot(up))
      .addScaledVector(zDir, -(punchInside + extraIn * 0.5))
    const trsf = new Trsf().coordSystemChange(origin, xDir, zDir)

    try {
      result = result.cut(trsf.transform(solid)) as Solid
    } catch (e) {
      console.warn('Skipping wall cutout cell:', e)
    }
  }

  const rng = mulberry32(opt.seed ?? 7)

  for (const bay of bays) {
    if (bay.length < 4) continue
    const uMin = bay[0].s + 1.4
    const uMax = bay[bay.length - 1].s - 1.4
    const bayLen = uMax - uMin
    if (bayLen < 8.0) continue

    const usableTop = (u: number) => sampleAtS(bay, u).hMo - topRail
    const topPts: Pt2[] = []
    const topSteps = Math.max(4, Math.ceil(bayLen / 3.0))
    for (let k = 0; k <= topSteps; k++) {
      const u = uMin + (k / topSteps) * bayLen
      topPts.push([u, usableTop(u)])
    }
    const avgH = topPts.reduce((acc, p) => acc + (p[1] - bottomRail), 0) / topPts.length
    const hMax = Math.max(...topPts.map(p => p[1])) + 2

    if (style === 'louvers') {
      const slotW = opt.slotWidth ?? 4.2
      const ribW = opt.ribWidth ?? 3.2
      const pitch = slotW + ribW
      const angleRad = ((opt.angle ?? 45) * Math.PI) / 180
      const dx = Math.cos(angleRad)
      const dy = Math.sin(angleRad)
      const nx = -dy
      const ny = dx
      const filletR = opt.filletRadius ?? slotW * 0.48

      const corners: Pt2[] = [[uMin, bottomRail], [uMax, bottomRail], [uMax, hMax], [uMin, hMax]]
      const projs = corners.map(([u, v]) => nx * u + ny * v)
      const pMin = Math.min(...projs)
      const pMax = Math.max(...projs)

      for (let p = pMin + pitch * 0.5; p <= pMax - pitch * 0.5; p += pitch) {
        let cell: Pt2[] = [[uMin, bottomRail], [uMax, bottomRail], [uMax, hMax], [uMin, hMax]]
        cell = clipHalfPlane(cell, nx, ny, p + slotW * 0.5)
        cell = clipHalfPlane(cell, -nx, -ny, -(p - slotW * 0.5))
        cell = clipToTopEnvelope(cell, topPts)
        if (cell.length >= 3) {
          const along = cell.map(([u, v]) => dx * u + dy * v)
          if (Math.max(...along) - Math.min(...along) >= 6.5) {
            applyCell(bay, cell, filletR)
          }
        }
      }
    } else if (style === 'truss') {
      const rib = opt.ribWidth ?? 3.0
      const filletR = opt.filletRadius ?? 3.0
      const pitch = opt.cellSize ?? Math.max(12, Math.min(20, avgH * 0.92))
      const nTris = Math.max(2, Math.round(bayLen / (pitch * 0.85)))
      const step = bayLen / nTris
      for (let i = 0; i < nTris; i++) {
        const u0 = uMin + i * step
        const u1 = uMin + (i + 1) * step
        const uMid = (u0 + u1) * 0.5
        const uPrev = i === 0 ? u0 : uMin + (i - 0.5) * step
        const uNext = i === nTris - 1 ? u1 : uMin + (i + 1.5) * step
        const tri: Pt2[] = i % 2 === 0
          ? [[uPrev, bottomRail], [uNext, bottomRail], [uMid, usableTop(uMid)]]
          : [[uPrev, usableTop(uPrev)], [uMid, bottomRail], [uNext, usableTop(uNext)]]
        let cell = clipHalfPlane(cleanConvexPoly(tri), -1, 0, -uMin)
        cell = clipHalfPlane(cell, 1, 0, uMax)
        cell = clipHalfPlane(cell, 0, -1, -bottomRail)
        cell = clipToTopEnvelope(cell, topPts)
        cell = insetConvexPoly(cell, rib * 0.5)
        applyCell(bay, cell, filletR)
      }
    } else if (style === 'arches') {
      const pillar = opt.ribWidth ?? 3.6
      const maxWin = opt.cellSize ?? 16.5
      const nWins = Math.max(1, Math.round(bayLen / maxWin))
      const segW = bayLen / nWins
      for (let i = 0; i < nWins; i++) {
        const a = uMin + i * segW + (i === 0 ? 0.4 : pillar * 0.5)
        const b = uMin + (i + 1) * segW - (i === nWins - 1 ? 0.4 : pillar * 0.5)
        if (b - a < 6.0) continue
        let cell: Pt2[] = [[a, bottomRail], [b, bottomRail], [b, hMax], [a, hMax]]
        cell = clipToTopEnvelope(cell, topPts)
        applyCell(bay, cell, opt.filletRadius ?? Math.min(4.8, (b - a) * 0.36))
      }
    } else if (style === 'slots') {
      const pillar = opt.ribWidth ?? 3.8
      const maxWin = opt.cellSize ?? 16.5
      const slotH = opt.slotWidth ?? 4.6
      const gapH = 3.2
      const nWins = Math.max(1, Math.round(bayLen / maxWin))
      const segW = bayLen / nWins
      const nBands = avgH >= 15.5 ? 2 : 1
      for (let i = 0; i < nWins; i++) {
        const a = uMin + i * segW + (i === 0 ? 0.5 : pillar * 0.5)
        const b = uMin + (i + 1) * segW - (i === nWins - 1 ? 0.5 : pillar * 0.5)
        if (b - a < 7.0) continue
        const hLow = Math.min(usableTop(a), usableTop((a + b) * 0.5), usableTop(b))
        const span = hLow - bottomRail
        if (span < slotH + 1.0) continue
        const bands = nBands === 2 && span >= slotH * 2 + gapH + 1.0
          ? [
            [
              bottomRail + (span - (slotH * 2 + gapH)) * 0.5,
              bottomRail + (span - (slotH * 2 + gapH)) * 0.5 + slotH,
            ],
            [
              bottomRail + (span - (slotH * 2 + gapH)) * 0.5 + slotH + gapH,
              bottomRail + (span - (slotH * 2 + gapH)) * 0.5 + slotH * 2 + gapH,
            ],
          ]
          : [[bottomRail + (span - slotH) * 0.5, bottomRail + (span + slotH) * 0.5]]
        for (const [v0, v1] of bands) {
          applyCell(bay, [[a, v0], [b, v0], [b, v1], [a, v1]], opt.filletRadius ?? slotH * 0.48)
        }
      }
    } else if (style === 'voronoi') {
      const cellSize = opt.cellSize ?? 11.5
      const ribWidth = opt.ribWidth ?? 2.4
      const filletRadius = opt.filletRadius ?? 2.6
      const nRows = avgH >= 14.0 ? 2 : 1
      const cols = Math.max(1, Math.round(bayLen / cellSize))
      const du = bayLen / cols

      let seeds: Pt2[] = []
      if (nRows === 2) {
        for (let col = 0; col < cols; col++) {
          const u = Math.max(uMin + 2.0, Math.min(uMax - 2.0, uMin + (col + 0.5) * du + (rng() - 0.5) * du * 0.34))
          const hTop = usableTop(u)
          const hSpan = hTop - bottomRail
          if (hSpan < 4.5) continue
          const frac = 0.27 + (rng() - 0.5) * 0.14
          seeds.push([u, Math.max(bottomRail + 1.8, Math.min(hTop - 1.8, bottomRail + frac * hSpan))])
        }
        for (let col = 0; col <= cols; col++) {
          const rawU = col === 0
            ? uMin + Math.min(3.0, du * 0.22)
            : col === cols
            ? uMax - Math.min(3.0, du * 0.22)
            : uMin + col * du
          const u = Math.max(uMin + 1.8, Math.min(uMax - 1.8, rawU + (rng() - 0.5) * du * 0.28))
          const hTop = usableTop(u)
          const hSpan = hTop - bottomRail
          if (hSpan < 4.5) continue
          const frac = 0.74 + (rng() - 0.5) * 0.14
          seeds.push([u, Math.max(bottomRail + 1.8, Math.min(hTop - 1.8, bottomRail + frac * hSpan))])
        }
      } else {
        for (let col = 0; col < cols; col++) {
          const u = Math.max(uMin + 1.8, Math.min(uMax - 1.8, uMin + (col + 0.5) * du + (rng() - 0.5) * du * 0.32))
          const hTop = usableTop(u)
          const hSpan = hTop - bottomRail
          if (hSpan < 4.5) continue
          const frac = (col % 2 === 0 ? 0.34 : 0.66) + (rng() - 0.5) * 0.1
          seeds.push([u, Math.max(bottomRail + 1.8, Math.min(hTop - 1.8, bottomRail + frac * hSpan))])
        }
      }
      if (seeds.length === 0) continue

      const computeWallCell = (idx: number, pts: Pt2[], applyInset: boolean): Pt2[] => {
        const [su, sv] = pts[idx]
        let poly: Pt2[] = [[uMin, bottomRail], [uMax, bottomRail], [uMax, hMax], [uMin, hMax]]
        for (let j = 0; j < pts.length; j++) {
          if (j === idx) continue
          const [ou, ov] = pts[j]
          const dx = ou - su
          const dy = ov - sv
          const dist = Math.hypot(dx, dy)
          if (dist < 1e-4) continue
          const nx = dx / dist
          const ny = dy / dist
          const d = nx * ((su + ou) * 0.5) + ny * ((sv + ov) * 0.5) - (applyInset ? ribWidth * 0.5 : 0)
          poly = clipHalfPlane(poly, nx, ny, d)
          if (poly.length < 3) return []
        }
        return clipToTopEnvelope(poly, topPts)
      }

      const relaxed: Pt2[] = []
      for (let i = 0; i < seeds.length; i++) {
        const cell = computeWallCell(i, seeds, false)
        const { area, centroid } = polyAreaAndCentroid(cell)
        const cand: Pt2 = [
          seeds[i][0] + 0.55 * (centroid[0] - seeds[i][0]),
          seeds[i][1] + 0.55 * (centroid[1] - seeds[i][1]),
        ]
        if (area > 12 && cand[0] > uMin + 0.8 && cand[0] < uMax - 0.8) {
          const hTop = usableTop(cand[0])
          if (cand[1] > bottomRail + 0.8 && cand[1] < hTop - 0.8) {
            relaxed.push(cand)
            continue
          }
        }
        relaxed.push(seeds[i])
      }
      seeds = relaxed

      for (let i = 0; i < seeds.length; i++) {
        applyCell(bay, computeWallCell(i, seeds, true), filletRadius, 12, 1.45)
      }
    }
  }

  return result
}
