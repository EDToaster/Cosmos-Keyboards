import { SCREWS } from '$lib/geometry/screws'
import { type Compound, drawCircle, type Solid } from 'replicad'
import { ClipperOffset, EndType, JoinType, Paths } from '../clipper'
import type { Cuttleform, Geometry, SpecificCuttleform, StiltsShell } from '../config'
import { joinWalls, screwInsertDimensions, wallSurfaces } from '../geometry'
import { BezierSketcher, CompBezierSurface } from '../modeling/bezier'
import { combine, type ShapeMesh } from '../modeling/index'
import { Vector } from '../modeling/transformation'
import { processPlate } from './art'
import type { StiltsGeometry } from './stiltsGeo'

function stiltsFloorZ(geo: Geometry): number {
  const walls = geo.allWallCriticalPoints()
  let minZ = geo.floorZ
  for (const w of walls) {
    minZ = Math.min(minZ, w.bo.origin().z, w.bi.origin().z)
  }
  return minZ
}

function stiltsPlateSketch(geo: Geometry) {
  const walls = geo.allWallCriticalPoints()
  const rawPts = walls.map(w => w.bo.origin())

  // Clean the 2D projection via a small Clipper opening so tilted wall projections have no slivers.
  let cleanPts: { x: number; y: number }[] = rawPts
  try {
    const out1 = new Paths()
    const c1 = new ClipperOffset(2, 0.5)
    c1.AddPath(rawPts, JoinType.jtRound, EndType.etClosedPolygon)
    c1.Execute(out1, -0.5)
    if (out1.length > 0 && out1[0].length >= 3) {
      const out2 = new Paths()
      const c2 = new ClipperOffset(2, 0.5)
      c2.AddPath(out1[0], JoinType.jtRound, EndType.etClosedPolygon)
      c2.Execute(out2, 0.5)
      if (out2.length > 0 && out2[0].length >= 3) {
        cleanPts = out2[0]
      }
    }
  } catch {
    // Fall back to deduplicated raw points if Clipper fails.
  }

  const pts: [number, number][] = []
  for (const p of cleanPts) {
    const prev = pts[pts.length - 1]
    if (!prev || Math.hypot(p.x - prev[0], p.y - prev[1]) > 0.1) {
      pts.push([p.x, p.y])
    }
  }
  while (pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 0.1) {
    pts.pop()
  }

  const sk = new BezierSketcher().movePointerTo(pts[0])
  for (let i = 1; i < pts.length; i++) {
    sk.lineTo(pts[i])
  }
  return sk.close()
}

function stiltsWallsSurface(geo: Geometry): CompBezierSurface {
  const surface = new CompBezierSurface()
  const wallPts = geo.allWallCriticalPoints()
  const patches = joinWalls(geo.c, wallPts.map(w => wallSurfaces(geo.c, w)), geo.worldZ, geo.bottomZ)
  patches.forEach(p => surface.addPatch(p))
  return surface
}

export function splitStiltsScrewInserts(_c: SpecificCuttleform<StiltsShell>, _geo: StiltsGeometry, inserts: Solid[]): Compound {
  return combine(inserts)
}

export function makeStiltsPlate(c: Cuttleform, geo: Geometry, _cut = false): { top: () => Promise<Solid>; bottom?: () => Promise<Solid> } {
  return {
    top: async () => {
      const floorZ = stiltsFloorZ(geo)
      const walls = geo.allWallCriticalPoints()
      const sketch = stiltsPlateSketch(geo).sketchOnPlane('XY', floorZ)
      let plate = sketch.extrude(-c.plateThickness) as Solid

      const insertDim = screwInsertDimensions(c)
      const pillarRadius = insertDim.outerBottomRadius
      const screwRadius = SCREWS[c.screwSize].plateDiameter / 2

      for (const pos of geo.screwPositions) {
        const p = pos.origin()
        // Find the nearest wall bottom height for this stilt pillar.
        let targetZ = floorZ + 5
        let bestDist = Infinity
        for (const w of walls) {
          const bi = w.bi.origin()
          const d = Math.hypot(bi.x - p.x, bi.y - p.y)
          if (d < bestDist) {
            bestDist = d
            targetZ = bi.z
          }
        }
        const pillarHeight = targetZ - floorZ
        if (pillarHeight > 0.5) {
          try {
            const pillar = drawCircle(pillarRadius)
              .sketchOnPlane('XY', floorZ - c.plateThickness / 2)
              .extrude(pillarHeight + c.plateThickness / 2)
              .translate(p.x, p.y, 0) as Solid
            plate = plate.fuse(pillar) as Solid
          } catch (e) {
            console.warn('Skipping stilts pillar fuse:', e)
          }
        }
        try {
          const hole = drawCircle(screwRadius)
            .sketchOnPlane('XY', floorZ - c.plateThickness - 0.5)
            .extrude(Math.max(pillarHeight, 0) + c.plateThickness + 1)
            .translate(p.x, p.y, 0) as Solid
          plate = plate.cut(hole) as Solid
        } catch (e) {
          console.warn('Skipping stilts screw hole cut:', e)
        }
      }

      if (c.plate) {
        plate = await processPlate(c, geo, plate)
      }
      return plate
    },
  }
}

export function makeStiltsPlateSimpleMesh(c: Cuttleform, geo: Geometry, _cut = false): ShapeMesh {
  const mesh = stiltsPlateSketch(geo).extrudeMesh(-c.plateThickness)
  const floorZ = stiltsFloorZ(geo)
  for (let i = 0; i < mesh.vertices.length; i += 3) {
    const v = new Vector().fromArray(mesh.vertices, i)
    v.z += floorZ
    mesh.vertices.set(v.xyz(), i)
  }
  return mesh
}

export function makeStiltsWalls(geo: Geometry): Solid {
  return stiltsWallsSurface(geo).toSolid(true, false)
}

export function makeStiltsWallsQuick(geo: Geometry): ShapeMesh {
  return stiltsWallsSurface(geo).toMesh()
}
