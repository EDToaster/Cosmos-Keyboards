import { draw, makeBox, type Solid } from 'replicad'
import type { Cuttleform, Geometry } from '../config'
import { wristRestGeometry } from '../geometry'
import Trsf, { Vector } from '../modeling/transformation'

const MIN_WRIST_REST_HEIGHT = 14
const EXTRUDE_HEIGHT = 250

export function wristRest(c: Cuttleform, geo: Geometry, wrSide: 'wristRestLeft' | 'wristRestRight'): Solid {
  const conf = c[wrSide]
  if (!conf) throw new Error('Wrist rest is not enabled')

  const wr = wristRestGeometry(c, geo, wrSide)

  // Perimeter ordered CCW in XY: leftStart -> leftEnd -> rightEnd -> rightStart -> back wall (right -> left).
  const backWall = wr.intermediatePointsBottom.length > 0 ? wr.intermediatePointsBottom : wr.intermediatePoints
  const rawPts = [wr.leftStart, wr.leftEnd, wr.rightEnd, wr.rightStart, ...backWall]

  const pts: [number, number][] = []
  for (const p of rawPts) {
    const prev = pts[pts.length - 1]
    if (!prev || Math.hypot(p.x - prev[0], p.y - prev[1]) > 0.1) {
      pts.push([p.x, p.y])
    }
  }
  while (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 0.1) {
    pts.pop()
  }
  if (pts.length < 3) throw new Error('Wrist rest outline collapsed')

  let pen = draw(pts[0])
  for (let i = 1; i < pts.length; i++) {
    pen = pen.lineTo(pts[i])
  }
  const sketch = pen.close().sketchOnPlane('XY', geo.floorZ)
  let solid = sketch.extrude(EXTRUDE_HEIGHT) as Solid

  // Build the tilted/sloped top plane cutter above the ergonomic palm surface.
  const palmCenter = new Vector(
    (wr.leftStart.x + wr.rightStart.x + wr.leftEnd.x + wr.rightEnd.x) / 4,
    (wr.leftStart.y + wr.rightStart.y + wr.leftEnd.y + wr.rightEnd.y) / 4,
    Math.max(geo.floorZ + MIN_WRIST_REST_HEIGHT, wr.origin[2] - 25),
  )

  const cutterBox = makeBox([-300, -300, 0], [300, 300, EXTRUDE_HEIGHT]) as Solid
  const tentRad = (conf.tenting * Math.PI) / 180
  const slopeRad = (conf.slope * Math.PI) / 180
  const yawRad = (conf.angle * Math.PI) / 180

  const cutTrsf = new Trsf()
    .translate(palmCenter.xyz())
    .rotate(yawRad, palmCenter.xyz(), [0, 0, 1])
    .rotate(slopeRad, palmCenter.xyz(), [1, 0, 0])
    .rotate(-tentRad, palmCenter.xyz(), [0, 1, 0])

  solid = solid.cut(cutTrsf.transform(cutterBox)) as Solid

  // Ensure the wrist rest never gets cut below a printable thickness on the desk.
  const floorCutter = makeBox([-500, -500, geo.floorZ - 200], [500, 500, geo.floorZ]) as Solid
  solid = solid.cut(floorCutter) as Solid

  try {
    solid = solid.fillet(2, e => e.not(f => f.inPlane('XY', geo.floorZ))) as Solid
  } catch {
    // Keep unfilleted solid if a sharp taper corner cannot take a 2 mm fillet.
  }

  return solid
}
