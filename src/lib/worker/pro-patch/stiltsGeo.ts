import { BaseGeometry } from '../cachedGeometry'
import type { SpecificCuttleform, StiltsShell } from '../config'
import { screwInsertDimensions, stiltsScrewWalls } from '../geometry'

export class StiltsGeometry extends BaseGeometry<SpecificCuttleform<StiltsShell>> {
  override get screwWalls() {
    const walls = this.allWallCriticalPoints()
    try {
      const offsetWalls = stiltsScrewWalls(this.c, walls, screwInsertDimensions(this.c).outerBottomRadius)
      if (offsetWalls.length >= 3) return offsetWalls
    } catch {
      // Fall back to base walls if polygon offset collapses on a tight layout.
    }
    return walls
  }
}
