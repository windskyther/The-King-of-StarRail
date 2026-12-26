import type { FighterDef } from '@engine/types/fighter';
import { AGLAEA_DEF } from './aglaea';
import { DANHENG_DEF } from './danheng';
import { FEIYING_DEF } from './feiying';
import { FIREFLY_DEF } from './firefly';
import { MARCH7_DEF } from './march7';

export const FIGHTER_LIST: readonly FighterDef[] = [
  FIREFLY_DEF,
  DANHENG_DEF,
  AGLAEA_DEF,
  FEIYING_DEF,
  MARCH7_DEF,
];

export const FIGHTER_ROSTER: Record<string, FighterDef> = {
  [FIREFLY_DEF.id]: FIREFLY_DEF,
  [DANHENG_DEF.id]: DANHENG_DEF,
  [AGLAEA_DEF.id]: AGLAEA_DEF,
  [FEIYING_DEF.id]: FEIYING_DEF,
  [MARCH7_DEF.id]: MARCH7_DEF,
};

export function getFighterDef(id: string): FighterDef {
  const def = FIGHTER_ROSTER[id];
  if (!def) {
    throw new Error(`Unknown fighter id: ${id}`);
  }
  return def;
}
