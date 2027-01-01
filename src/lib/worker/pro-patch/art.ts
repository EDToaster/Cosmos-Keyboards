import { drawCircle, type Solid } from 'replicad'
import type { Cuttleform, Geometry } from '../config'
import Trsf, { Vector } from '../modeling/transformation'

const FOOT_CLEARANCE = 0.15
const MIN_PLATE_REMAINING = 0.5
const ART_DEPTH = 0.6

function basisForUp(up: Vector): { x: Vector; z: Vector } {
  const z = up.clone().normalize()
  const ref = Math.abs(z.x) < 0.9 ? new Vector(1, 0, 0) : new Vector(0, 1, 0)
  const x = ref.sub(z.clone().multiplyScalar(ref.dot(z))).normalize()
  return { x, z }
}

function makeRing(innerRadius: number, outerRadius: number, height: number): Solid {
  const outer = drawCircle(outerRadius).sketchOnPlane('XY').extrude(height) as Solid
  if (innerRadius <= 0) return outer
  const inner = drawCircle(innerRadius).sketchOnPlane('XY').extrude(height + 0.2).translateZ(-0.1) as Solid
  return outer.cut(inner) as Solid
}

export async function processPlate(c: Cuttleform, geo: Geometry, model: Solid): Promise<Solid> {
  if (!c.plate) return model

  const isTilt = c.shell.type === 'tilt'
  const up = isTilt ? new Vector(0, 0, 1) : geo.worldZ
  const plateTopZ = isTilt ? geo.floorZ : geo.bottomZ
  const plateBottomZ = plateTopZ - c.plateThickness
  const { x: basisX, z: basisZ } = basisForUp(up)

  let result = model

  // Cut rubber-foot recesses into the bottom face of the plate.
  const footDepth = Math.min(c.plate.footHeight, Math.max(0, c.plateThickness - MIN_PLATE_REMAINING))
  const footRadius = c.plate.footDiameter / 2 + FOOT_CLEARANCE
  const feet = geo.footPositions || []
  if (footDepth > 0.05 && c.plate.footDiameter > 0 && feet.length > 0) {
    const baseCyl = drawCircle(footRadius).sketchOnPlane('XY').extrude(footDepth + 0.1) as Solid
    for (const pos of feet) {
      try {
        const origin = pos.clone().addScaledVector(basisZ, plateBottomZ - pos.dot(basisZ) - 0.1)
        const trsf = new Trsf().coordSystemChange(origin, basisX, basisZ)
        result = result.cut(trsf.transform(baseCyl.clone())) as Solid
      } catch (e) {
        console.warn('Skipping foot recess cut:', e)
      }
    }
  }

  // Optional decorative engraving on the underside of the plate.
  const artDepth = Math.min(ART_DEPTH, Math.max(0, c.plateThickness - 1.0))
  if (c.plate.art && artDepth > 0.1 && geo.plateArtOrigin) {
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
