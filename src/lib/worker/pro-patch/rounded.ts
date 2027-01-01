import type { Cuttleform } from '../config'
import { type Curve, type Line, lineToCurve, makeLine, type WallCriticalPoints } from '../geometry'
import type { Vector } from '../modeling/transformation'
import type Trsf from '../modeling/transformation'

function roundedCornerCurve(
  topPt: Trsf,
  bottomPt: Trsf,
  outDir: Vector,
  upDir: Vector,
  horizontal: number,
  vertical: number,
  reverse: boolean,
): Curve {
  const topOrigin = topPt.origin()
  const bottomOrigin = bottomPt.origin()
  const diff = bottomOrigin.clone().sub(topOrigin)

  if (outDir.lengthSq() < 1e-12 || upDir.lengthSq() < 1e-12) {
    return reverse ? lineToCurve(bottomPt, topPt) : lineToCurve(topPt, bottomPt)
  }

  const out = outDir.clone().normalize()
  const up = upDir.clone().normalize()
  const cos = out.dot(up)
  const denom = 1 - cos * cos
  if (denom < 1e-4) {
    return reverse ? lineToCurve(bottomPt, topPt) : lineToCurve(topPt, bottomPt)
  }

  // Intersection of ray (top + alpha * out) and ray (bottom + beta * up)
  const alpha = (diff.dot(out) - cos * diff.dot(up)) / denom
  const beta = (cos * diff.dot(out) - diff.dot(up)) / denom
  if (alpha <= 1e-3 || beta <= 1e-3) {
    return reverse ? lineToCurve(bottomPt, topPt) : lineToCurve(topPt, bottomPt)
  }

  const h = Math.max(0, Math.min(1, horizontal))
  const v = Math.max(0, Math.min(1, vertical))

  const pTopVec = topOrigin.clone().addScaledVector(out, alpha * h)
  const pBotVec = bottomOrigin.clone().addScaledVector(up, beta * v)

  const minZ = bottomOrigin.dot(up)
  const topZ = pTopVec.dot(up)
  if (topZ < minZ) {
    pTopVec.addScaledVector(up, minZ - topZ)
  }

  const pTop = topPt.cleared().translate(pTopVec.xyz())
  const pBot = bottomPt.cleared().translate(pBotVec.xyz())
  return reverse ? [bottomPt, pBot, pTop, topPt] : [topPt, pTop, pBot, bottomPt]
}

export function wallBezier(
  conf: Cuttleform,
  a: Trsf,
  b: Trsf,
  c: Trsf,
  d: Trsf,
  _wb: WallCriticalPoints,
  _wc: WallCriticalPoints,
  worldZ: Vector,
  bottomZ: number,
): [Trsf, Trsf, Trsf, Trsf] {
  const A = a.origin()
  const B = b.origin()
  const C = c.origin()
  const D = d.origin()

  const seg = C.clone().sub(B)
  const segLen = seg.length()
  if (segLen < 1e-6) {
    return [b, b, c, c]
  }

  const uSeg = seg.clone().divideScalar(segLen)
  const prev = B.clone().sub(A)
  const prevLen = prev.length()
  const uPrev = prevLen > 1e-6 ? prev.divideScalar(prevLen) : uSeg.clone()

  const next = D.clone().sub(C)
  const nextLen = next.length()
  const uNext = nextLen > 1e-6 ? next.divideScalar(nextLen) : uSeg.clone()

  // Strictly reversal-symmetric unit tangents at B and C so web and wall edges match exactly.
  let tB = uPrev.add(uSeg)
  if (tB.lengthSq() > 1e-12) tB.normalize()
  else tB = uSeg.clone()

  let tC = uSeg.clone().add(uNext)
  if (tC.lengthSq() > 1e-12) tC.normalize()
  else tC = uSeg.clone()

  const divisor = Math.max(conf.rounded.side?.divisor ?? 3, 1.5)
  const tangentLen = segLen / divisor

  const p1Vec = B.clone().addScaledVector(tB, tangentLen)
  const p2Vec = C.clone().addScaledVector(tC, -tangentLen)

  if (Number.isFinite(bottomZ)) {
    const z1 = p1Vec.dot(worldZ)
    if (z1 < bottomZ) p1Vec.addScaledVector(worldZ, bottomZ - z1)
    const z2 = p2Vec.dot(worldZ)
    if (z2 < bottomZ) p2Vec.addScaledVector(worldZ, bottomZ - z2)
  }

  return [
    b,
    b.cleared().translate(p1Vec.xyz()),
    c.cleared().translate(p2Vec.xyz()),
    c,
  ]
}

export function wallCurveRounded(
  conf: Cuttleform,
  a: Trsf,
  b: Trsf,
  c: Trsf,
  d: Trsf,
  wb: WallCriticalPoints,
  wc: WallCriticalPoints,
  worldZ: Vector,
  bottomZ: number,
): Curve {
  const isKeyEdgePoint = (b === wb.ti && c === wc.ti) || (b === wb.ki && c === wc.ki)
  if (isKeyEdgePoint && wb.nRoundNext && wc.nRoundPrev) {
    return lineToCurve(b, c)
  }
  return wallBezier(conf, a, b, c, d, wb, wc, worldZ, bottomZ)
}

export function wallSurfacesOuterRoundedTop(c: Cuttleform, wall: WallCriticalPoints): Line[] {
  const { ti, to, mo, bo } = wall
  const horizontal = c.rounded.top?.horizontal ?? 0.25
  const vertical = c.rounded.top?.vertical ?? 0.67

  const upperOuter: Line = {
    ...makeLine(to, mo, wall),
    curve: roundedCornerCurve(to, mo, to.axis(1, 0, 0), bo.axis(0, 0, 1), horizontal, vertical, false),
  }

  if (c.shell.type === 'basic' && c.shell.embedded) {
    const boLow = bo.translated(0, 0, -c.plateThickness)
    return [
      makeLine(ti, to, wall, wall.nRoundNext, wall.nRoundPrev, false, false),
      upperOuter,
      makeLine(mo, boLow, wall),
    ]
  }

  return [
    makeLine(ti, to, wall, wall.nRoundNext, wall.nRoundPrev, false, false),
    upperOuter,
    makeLine(mo, bo, wall),
  ]
}

export function wallSurfacesInnerRoundedTop(c: Cuttleform, wall: WallCriticalPoints): Line[] {
  const { ti, bo, bi, mi, ki } = wall
  const horizontal = c.rounded.top?.horizontal ?? 0.25
  const vertical = c.rounded.top?.vertical ?? 0.67

  const upperInner: Line = {
    ...makeLine(mi, ki, wall, false, false, wall.nRoundNext, wall.nRoundPrev),
    curve: roundedCornerCurve(ki, mi, ti.axis(1, 0, 0), bi.axis(0, 0, 1), horizontal, vertical, true),
  }

  if (c.shell.type === 'basic' && c.shell.embedded) {
    const boLow = bo.translated(0, 0, -c.plateThickness)
    const biLow = bi.translated(0, 0, -c.plateThickness)
    return [
      makeLine(boLow, biLow, wall),
      makeLine(biLow, bi, wall),
      makeLine(bi, mi, wall),
      upperInner,
      makeLine(ki, ti, wall, wall.nRoundNext, wall.nRoundPrev, wall.nRoundNext, wall.nRoundPrev),
    ]
  }

  return [
    makeLine(bo, bi, wall),
    makeLine(bi, mi, wall),
    upperInner,
    makeLine(ki, ti, wall, wall.nRoundNext, wall.nRoundPrev, wall.nRoundNext, wall.nRoundPrev),
  ]
}
