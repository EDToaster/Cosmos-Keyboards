import type { Cuttleform } from '../config'
import type { WallCriticalPoints } from '../geometry'
import { Vector } from '../modeling/transformation'

export function stiltsScrewOrigin(_c: Cuttleform, i: number, walls: WallCriticalPoints[]): Vector {
  const whole = ((Math.floor(i) % walls.length) + walls.length) % walls.length
  const fraction = i - Math.floor(i)
  const thisWall = walls[whole].bi.origin()
  const nextWall = walls[(whole + 1) % walls.length].bi.origin()
  return new Vector(thisWall).lerp(nextWall, fraction)
}
