import type { StoryBeat } from './types';

/** Beats fire once, in any order, when their condition holds. */
export const STORY: StoryBeat[] = [
  { id: 'shelf', when: { ordersDone: 1 } },
  // The guild's board: the third job on is picked from it.
  { id: 'board', when: { ordersDone: 2, owns: ['guild'] } },
  {
    id: 'finale',
    when: {
      all: [{ flag: 'board' }, { any: [{ all: [{ ordersDone: 11 }, { time: 320 }] }, { all: [{ ordersDone: 8 }, { time: 390 }] }] }],
    },
  },
];
