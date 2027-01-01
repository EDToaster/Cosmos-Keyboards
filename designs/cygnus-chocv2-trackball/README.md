# Cygnus Choc v2 + 34 mm Trackball (Low-Profile Inline-Thumb)

Custom 3x6+3 split keyboard modeled in Cosmos Expert Mode (requires the `pro-features` branch for rounded top and concave side walls).

## Hardware Spec

- Layout: 42 keys (3x6 finger columns + 3 collinear, level thumb keys per half)
- Switches: Kailh Choc v2 (`choc-v2`, `keyBasis: 'choc'`)
- Left controller: Seeed Studio XIAO nRF52840
- Right controller: nice!nano v2 / nRFMicro
- Right trackball: 34 mm ball, ball bearings, inside thumb cluster
- Trackball sensor: Circular 32 mm [AliExpress PMW3610 module](https://www.aliexpress.com/item/1005006913778101.html) (`AliExpress (ZMK)`, 26.45 mm M2 heat-set inserts)
- Fasteners: M3 heat-set inserts (`clearScrews: true`), 2.0 mm structural-truss bottom plate (`plate.cutout.type = 'truss'`, also supports `'voronoi'`)
- Feet: 5 recessed rubber-foot pockets per half (11.3 mm dia x 2.0 mm deep for 11 mm feet) with localized +0.8 mm internal boss pads so keyboard height stays unchanged
- Side walls: 45 deg aero louver gill cutouts (`wallCutout.type = 'louvers'`, also supports `'truss'`, `'arches'`, `'slots'`, and `'voronoi'`) preserving solid top/bottom rails, corner pillars, M3 screw bosses, and USB-C bays

## Key Dimensions (Desk at Z = 0)

- Both halves matched to identical `bottomZ = -28.565 mm` (`plateThickness = 2.0 mm`)
- Lowest finger key socket: ~17.1 mm above desk
- Highest finger key socket: ~39.3 mm above desk
- All 3 inline thumb key sockets: ~33.7 mm above desk (0 deg fan, 0 mm vertical step)
- Trackball rim-to-thumb transition: flush (+0.03 mm), 5.0 mm socket gap
- PMW3610 circular PCB clearance above bottom plate: >= 1.1 mm at lowest rim edge, ~2.6 mm under center solder pads

## Usage

Export all 6 print-ready STLs (`left-case.stl`, `left-plate.stl`, `left-holder.stl`, `right-case.stl`, `right-plate.stl`, `right-holder.stl`) to `designs/cygnus-chocv2-trackball/out/`:

```bash
bun designs/cygnus-chocv2-trackball/export-stl.ts
```

Or open the interactive configurator on `pro-features` (`bun run dev`) and paste `designs/cygnus-chocv2-trackball/config.ts` into Expert Mode.
