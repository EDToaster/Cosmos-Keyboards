/**
 * Export print-ready STL files for the Cygnus Choc v2 + 34mm Trackball split keyboard.
 *
 * Run from the repository root:
 *   bun designs/cygnus-chocv2-trackball/export-stl.ts
 *
 * Writes print-ready STLs to designs/cygnus-chocv2-trackball/out/ (gitignored):
 *   left-case.stl, left-plate.stl, left-holder.stl
 *   right-case.stl, right-plate.stl, right-holder.stl
 */

import { mkdir, readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import { type AnyShape, drawRectangle, importSTEP, type Solid } from 'replicad'
import { run } from '../../src/lib/runner/api'
import { type Cuttleform, newGeometry, setBottomZ } from '../../src/lib/worker/config'
import { boardHolder, cutWithConnector, makePlate, makerScrewInserts, makeWalls, webSolid } from '../../src/lib/worker/model'
import { Assembly } from '../../src/lib/worker/modeling/assembly'
import { blobSTL, combine } from '../../src/lib/worker/modeling/index'
import Trsf from '../../src/lib/worker/modeling/transformation'
import { processWalls } from '../../src/lib/worker/pro-patch/art'
import { setup } from '../../src/model_gen/node-model'
import { trackballSocket } from '../../src/model_gen/parametric/trackball-gen'

const DESIGN_DIR = import.meta.dir
const OUT_DIR = join(DESIGN_DIR, 'out')

await setup()

// Build the two socket solids directly from tracked sources (no `make` step required)
const chocBuf = await readFile('src/assets/key-choc.step')
const chocBase = await importSTEP(new Blob([chocBuf])) as Solid
const chocV2Solid = chocBase.fuse(
  drawRectangle(18, 18).cut(drawRectangle(17.5, 16.5)).sketchOnPlane('XY').extrude(-2.2) as Solid,
)
chocBase.delete()
const trackballSolid = trackballSocket({ diameter: 34, bearings: 'Ball', sensor: 'AliExpress (ZMK)' })

function buildKeyHoles(conf: Cuttleform, transforms: Trsf[]) {
  const solids = transforms.map((t, i) => {
    const base = conf.keys[i].type === 'trackball' ? trackballSolid : chocV2Solid
    return t.transform(base.clone())
  })
  return combine(solids)
}

function buildHalfCase(conf: Cuttleform, flip: boolean): Assembly {
  const geo = newGeometry(conf)
  const assembly = new Assembly()
  let walls = makeWalls(conf, geo.allWallCriticalPoints(), geo.worldZ, geo.bottomZ).toSolid(true, false)
  if (geo.connectorOrigin) walls = cutWithConnector(conf, walls, geo.connectorOrigin)
  if (conf.wallCutout) walls = processWalls(conf, geo, walls)
  const web = webSolid(conf, geo).toSolid(true, true)
  const flipper = flip ? new Trsf().scaleIsDangerous(-1, 1, 1) : new Trsf()
  const holes = buildKeyHoles(conf, geo.keyHolesTrsfs.map(t => t.multiply(flipper)))
  const inserts = geo.screwPositions.length ? makerScrewInserts(conf, geo, ['base']) : null

  assembly.add('Walls', walls)
  assembly.add('Web', web)
  assembly.add('Switch Holders', holes)
  if (inserts) assembly.add('Screw Attachments', inserts)
  return assembly.transform(new Trsf().translate(0, 0, -geo.floorZ))
}

async function writeSTL(shape: AnyShape | Assembly, filename: string, flip: boolean) {
  const oriented = flip ? shape.mirror('YZ', [0, 0, 0]) : shape
  const blob = blobSTL(oriented, { tolerance: 1e-2, angularTolerance: 1 })
  const buf = Buffer.from(await blob.arrayBuffer())
  await writeFile(join(OUT_DIR, filename), buf)
  return buf.length
}

const src = await readFile(join(DESIGN_DIR, 'config.ts'), 'utf8')
const { newConf, err } = run(src)
if (err || !newConf?.left || !newConf?.right) {
  throw err ?? new Error('Failed to evaluate designs/cygnus-chocv2-trackball/config.ts')
}

setBottomZ(newConf)
await mkdir(OUT_DIR, { recursive: true })

for (const side of ['left', 'right'] as const) {
  const conf = newConf[side]!
  const flip = side === 'left'
  const geo = newGeometry(conf)

  const t0 = performance.now()
  const caseAssembly = buildHalfCase(conf, flip)
  const caseBytes = await writeSTL(caseAssembly, `${side}-case.stl`, flip)
  console.log(`Wrote ${side}-case.stl (${(caseBytes / 1024).toFixed(0)} KB, ${((performance.now() - t0) / 1000).toFixed(1)}s)`)

  const t1 = performance.now()
  const plate = (await makePlate(conf, geo, true, true).top()).translateZ(-geo.floorZ)
  const plateBytes = await writeSTL(plate, `${side}-plate.stl`, flip)
  console.log(`Wrote ${side}-plate.stl (${(plateBytes / 1024).toFixed(0)} KB, ${((performance.now() - t1) / 1000).toFixed(1)}s)`)

  const t2 = performance.now()
  const holder = boardHolder(conf, geo).translateZ(-geo.floorZ)
  const holderBytes = await writeSTL(holder, `${side}-holder.stl`, flip)
  console.log(`Wrote ${side}-holder.stl (${(holderBytes / 1024).toFixed(0)} KB, ${((performance.now() - t2) / 1000).toFixed(1)}s)`)
}
