// Cygnus-inspired 3x6+3 Choc v2 split keyboard with integrated 34mm thumb trackball
// - Left half:  Seeed Studio XIAO nRF52840 (no trackball)
// - Right half: nice!nano v2 / nRFMicro + inside 34mm ball-bearing trackball (AliExpress circular PMW3610)
// - Low-profile inline thumb cluster with Pro rounded top & concave sides
//
// Usage: paste into Cosmos Expert Mode (on the `pro-features` branch) or run
//   bun designs/cygnus-chocv2-trackball/export-stl.ts

const options = {
  wallThickness: 2.8,
  wallShrouding: 0,
  wallXYOffset: 2.2,
  wallZOffset: 10.5,
  webThickness: 0,
  webMinThicknessFactor: 0.85,
  verticalClearance: 0.2,
  plateThickness: 2.0,
  keyBasis: 'choc',
  screwIndices: [-1, -1, -1, -1, -1, -1],
  screwCountersink: true,
  screwSize: 'M3',
  screwType: 'screw insert',
  clearScrews: true,
  connectors: [{ preset: 'usb', size: 'average' }],
  connectorIndex: -1,
  microcontrollerAngle: 0,
  fastenMicrocontroller: true,
  flipConnectors: false,
  wristRestLeft: null,
  wristRestRight: null,
  wristRestOrigin: null,
  shell: { type: 'basic', lip: false, embedded: false },
  rounded: {
    top: { horizontal: 0.25, vertical: 0.67 },
    side: { divisor: 3, concavity: 2.3 },
  },
  wallCutout: {
    type: 'voronoi',
    cellSize: 11.5,
    ribWidth: 2.4,
    topRail: 1.5,
    bottomRail: 2.6,
    filletRadius: 2.6,
    seed: 7,
  },
}

// Finger column definitions: [colIndex, colCurvature, dy, dz, leftLabels, rightLabels, home]
const columns = [
  [-2.5, 16.0, -2.4, 2.4, 'tgb', 'yhn', null],
  [-1.5, 16.5, 0.0, 0.4, 'rfv', 'ujm', 'index'],
  [-0.5, 19.5, 6.0, -2.8, 'edc', 'ik,', 'middle'],
  [0.5, 15.2, 0.4, 0.4, 'wsx', 'ol.', 'ring'],
  [1.5, 15.2, -10.3, 3.0, 'qaz', 'p;/', 'pinky'],
  [2.5, 16.2, -12.0, 3.8, '⇥⌃⇧', "⌫'⏎", null],
]

// Helper functions build keys in right-hand coordinates; `left.keys` is mirrored into
// left-hand coordinates as expected by Cosmos Expert Mode (which mirrors internally for
// geometry generation and flips back on display / STL export).
const fingerPlane = new Trsf()
  .rotate(-8, [0, 0, 0], [1, 0, 0], false)
  .rotate(7, [0, 0, 0], [0, 1, 0], false)
  .translate(24, 34, -11)

function makeFingers(side) {
  const keys = []
  for (const [col, cv, dy, dz, leftLetters, rightLetters, home] of columns) {
    const letters = side === 'right' ? rightLetters : leftLetters
    for (let r = 0; r < 3; r++) {
      const keycap = { letter: letters[r], row: r + 2, profile: 'choc' }
      if (r === 1 && home) keycap.home = home
      keys.push({
        type: 'choc-v2',
        aspect: 1,
        cluster: 'fingers',
        position: new Trsf()
          .placeRow({
            row: r - 1,
            spacingOfRows: 19.8,
            curvatureOfColumn: cv,
            curvatureOfColumnDisparity: 0,
            arc: 0,
            columnForArc: col,
          })
          .translate(0, dy, dz)
          .placeColumn({ column: col, spacingOfColumns: 19.5, curvatureOfRow: 5.5 })
          .transformBy(fingerPlane),
        keycap,
      })
    }
  }
  return keys
}

function makeThumbs(side, withTrackball) {
  const thumbOrigin = new Trsf()
    .rotate(5, [0, 0, 0], [1, 0, 0])
    .rotate(0, [0, 0, 0], [0, 1, 0])
    .rotate(8, [0, 0, 0], [0, 0, 1])
    .translate(withTrackball ? 3 : -6, -18.5, 3.5)

  const labels = side === 'left' ? '⌘␣⇧' : '⏎⌫⌥'
  const keys = []
  for (let i = 0; i < 3; i++) {
    const keycap = { letter: labels[i], row: 5, profile: 'choc' }
    if (i === 1) keycap.home = 'thumb'
    keys.push({
      type: 'choc-v2',
      aspect: 1,
      cluster: 'thumbs',
      position: new Trsf()
        .translate((i - 1) * 19.5, 0, 0)
        .transformBy(thumbOrigin),
      keycap,
    })
  }

  if (withTrackball) {
    keys.push({
      type: 'trackball',
      aspect: 1,
      cluster: 'thumbs',
      variant: { size: '34mm', bearings: 'Ball', sensor: 'AliExpress (ZMK)' },
      size: { sides: 24 },
      position: new Trsf()
        .rotate(4, [0, 0, 0], [1, 0, 0])
        .rotate(-4, [0, 0, 0], [0, 1, 0])
        .translate(-52, -19, 8.5),
    })
  }

  return keys
}

const plateCutout = {
  type: 'truss',
  cellSize: 44,
  ribWidth: 3.8,
  rimWidth: 5.5,
  filletRadius: 6.5,
}

export default {
  left: {
    ...options,
    microcontroller: 'seeed-studio-xiao-nrf52840',
    plate: {
      footIndices: [22, 4, 7, 9, 16],
      footDiameter: 11,
      footHeight: 2,
      cutout: plateCutout,
    },
    keys: mirror([...makeFingers('left'), ...makeThumbs('left', false)], false),
  },
  right: {
    ...options,
    microcontroller: 'nrfmicro-or-nicenano',
    plate: {
      footIndices: [33, 2, 8, 12, 18],
      footDiameter: 11,
      footHeight: 2,
      cutout: plateCutout,
    },
    keys: [...makeFingers('right'), ...makeThumbs('right', true)],
  },
}
