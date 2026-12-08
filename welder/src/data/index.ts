import type { GameData } from './types';
import { PARTS } from './parts';
import { CUSTOMERS } from './customers';
import { INTRO, WALKIN, BOARD, FINALE } from './orders';
import { UPGRADES } from './upgrades';
import { STORY } from './story';
import { ELECTRODES } from './electrodes';

export const DATA: GameData = {
  parts: PARTS,
  customers: CUSTOMERS,
  intro: INTRO,
  pools: { walkin: WALKIN, board: BOARD },
  finale: FINALE,
  upgrades: UPGRADES,
  electrodes: ELECTRODES,
  story: STORY,
};

export { BALANCE } from './balance';
export type * from './types';
