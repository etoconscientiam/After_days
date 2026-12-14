/** Every tuning number of the slice lives here. Units: mm, seconds, coppers (100 to a silver, 100 silvers to a gold). Current I is relative (1 = nominal). */
export const BALANCE = {
  dt: 1 / 60,

  weld: {
    cellMM: 2,
    /** Distance from the joint where scratching the electrode can light the arc. */
    strikeRadius: 14,
    /** Electrode travel needed to strike (scratch). */
    scratchMM: 6,
    /** ...or this long holding the rod on the joint (a touch start). */
    touchTime: 0.35,
    /** Pressing on a pool this hot relights without scratching. */
    hotRestart: 0.75,
    /** Lateral distance at which the arc still feeds the joint. */
    captureMM: 10,
    /** Lateral fall-off of heat into the joint. */
    lateralSigma: 4.5,
    /** Travel speed (mm/s) that is ideal for a sheet at nominal current. */
    vIdeal: 15,
    /** Filler deposited per mm at the ideal speed (1 = joint just filled). */
    deposit: 1.3,
    /** Heat brought by the arc, heat-units * mm per second. */
    heatGain: 14.5,
    heatSigma: 3,
    metalSigma: 2.2,
    /** Exponential cooling rate, 1/s. */
    cool: 0.8,
    /** Heat conduction along the seam, mm^2/s. */
    diffuse: 7,
    /** Fusion is zero below fuseLow and full above fuseHigh. */
    fuseLow: 0.85,
    fuseHigh: 1.3,
    /** A cell counts as filled at this much metal. */
    fillMin: 0.55,
    /** Time between bead ripples (the arc's pulse). */
    rippleDt: 0.085,
    /** mm of bead between beats of the feel (a ding for a clean stretch). */
    beatMm: 14,
    speedTau: 0.16,
    rippleCap: 1400,
    spatterDotCap: 160,
    /** Direction from the bench to the welder's eye; a joint is reachable while it faces this way. */
    reachDir: [0, 0.66, 0.75] as [number, number, number],
    /** Least facing (cosine) at which the rod reaches the joint. */
    reachMin: 0.12,
    /** How fast the hands turn the part to a joint (rad/s), and by keys. */
    turnRate: 3.2,
    keyTurn: 1.7,
  },

  arc: {
    startL: 2.6,
    idealL: 2.5,
    goodLo: 1.6,
    goodHi: 3.5,
    stickL: 0.75,
    breakL: 6.5,
    /** The electrode burns off, so the arc slowly grows unless fed down (mm/s at I=1). */
    drift: 0.25,
    /** Mouse wheel: mm per notch. Keys: mm per second. */
    wheelStep: 0.45,
    keyRate: 3.5,
    /** Arc outs per second per unit of current below stableI. */
    sputterK: 7,
  },

  spatter: {
    base: 5,
    longK: 26,
    unstableK: 40,
    stickChance: 0.18,
  },

  pores: {
    base: 0.004,
    longK: 0.22,
    coldK: 0.03,
  },

  electrode: {
    /** A bare rod burns fast; coated ones last longer (upgrades.ts). */
    arcSeconds: 15,
    swapTime: 0.9,
  },

  /**
   * Tacks. A long joint welded straight through pulls out of line with the heat: the further the run goes
   * with nothing holding the joint ahead (a tack, or laid metal gone cold), the worse the fit where the bead
   * comes later. A tack is a short touch of the arc that stays put.
   */
  tack: {
    /** Joints shorter than this hold by themselves. */
    minLen: 60,
    /** Nothing within this far ahead (mm; or a share of a long joint) and the joint drifts. */
    span: 40,
    spanShare: 1 / 4.5,
    /** How fast the drift grows while the arc runs unheld (per second), and its ceiling. */
    grow: 0.08,
    max: 0.6,
    /** What a fully drifted cell loses of its score. */
    loss: 0.45,
    /** A tack: the arc out again within this long, having moved less than this. */
    maxTime: 0.9,
    maxTravel: 8,
    /** Laid metal holds once it has cooled below this. */
    solidHeat: 0.7,
  },

  chip: {
    radius: 12,
    cooldown: 0.09,
    /** Held down, a knock every this many seconds. */
    holdEvery: 0.16,
    chunkMin: 4,
    chunkMax: 11,
    inspectTime: 1.7,
  },

  /**
   * The hand gets set with the jobs: the first weld is hard, by the third the tempo forgives noticeably
   * (filler and heat partly follow the travel; 1 = the evened tempo of the machine). By orders done.
   */
  /**
   * The heat bar by the holder: the hottest metal around the puddle as a share of where the part burns
   * through. Measured off the master's hand: right tempo keeps it near 0.5; slow, near 0.65; crawling, 0.85 (holes).
   */
  gauge: { heatLo: 0.46, heatHi: 0.7, burnAt: 0.8, offMM: 4 },
  /**
   * The pacer on the joint, in screen pixels of the low-res picture: how far it leads at the right tempo, how far
   * it moves within the tempo band and per unit of log-speed outside it, its reach and its size. `ringMM` is the
   * arc length that fills the arc-height ring.
   */
  pace: { lead: 24, inBand: 5, outK: 30, min: -14, max: 60, size: 9, ringMM: 6 },
  assist: {
    tempo: [0, 0.35, 0.6] as number[],
    /** The arc lengthens as the rod burns this much slower at full assist. */
    drift: 0.5,
    /** Bead per mm stays full between these shares of the right filler (the tempo's green band). */
    fillLo: 0.85,
    fillHi: 1.35,
  },

  /** The buy-up and the window (sim/flips.ts). */
  flip: {
    /** Cards on offer at a time; a new one after a purchase in this many seconds; the oldest turns over. */
    offers: 3,
    refill: 20,
    turnover: 90,
    /** Bought and not yet mended: how many can wait. */
    stash: 2,
    /** A mended thing is worth this many times what the board pays to mend one. */
    worthMul: 1.4,
    /** The seller asks this share of its mended worth. */
    cost: [0.4, 0.6] as [number, number],
    demand: [0.6, 1.5] as [number, number],
    /** Seconds a thing at its worth, mended perfectly and wanted plainly (demand 1), waits for its buyer. */
    saleSec: 40,
    /** Quality: a rough mend still finds a buyer at this share of the pace. */
    qBase: 0.25,
    /** Under its worth it goes faster (up to this many times); over it, buyers fall away fast. */
    cheapK: 2.5,
    cheapMax: 3,
    dearK: 4,
    /** The price slider: from this share of the worth to that. */
    priceRange: [0.5, 2] as [number, number],
  },

  quality: {
    grades: [
      { id: 'clean', min: 0.82 },
      { id: 'fair', min: 0.64 },
      { id: 'rough', min: 0.42 },
      { id: 'bad', min: 0 },
    ] as const,
    /** pay = base × (payMin + (1 − payMin)·q^payExp) × electrode tier × reputation, at least minPay. */
    payMin: 0.4,
    payExp: 1,
    failedReqMul: 0.7,
    minPay: 200,
  },

  mask: {
    animTime: 0.16,
    glareRise: 0.06,
    glareFall: 0.3,
    afterRise: 1.6,
    afterFall: 2.4,
  },

  power: {
    flowCold: 0.28,
    flowTau: 2.5,
    wheelTau: 1.3,
    dipRate: 0.05,
    dipColdRate: 0.22,
    dipDepth: [0.12, 0.38] as [number, number],
    dipLen: [0.35, 1.3] as [number, number],
    ripple: 0.025,
    loadSag: 0.05,
  },

  clock: {
    /** Seconds until full night. */
    duskEnd: 380,
    nightAt: 340,
  },

  /** Each order handed over raises what new orders pay (the workshop's name), up to a cap. */
  reputation: {
    perOrder: 0.05,
    maxOrders: 10,
    /** What each job brought back and not yet put right takes off it. */
    perReturn: 0.05,
  },

  /** A job that comes out bad comes back: always if bad, sometimes if rough; it pays part of the first fee. */
  returns: {
    roughChance: 0.2,
    after: [30, 55] as [number, number],
    payMul: 0.5,
    minPay: 200,
    /** Nothing comes back until this many orders have been handed over (a beginner is not fined twice). */
    afterOrders: 6,
  },

  board: {
    size: 3,
    arriveEvery: 20,
    startOrders: 3,
  },

  apprentice: {
    setup: 4,
    swap: 1.6,
    chip: 4,
    handOver: 1.5,
    sampleDt: 0.05,
    maxSamples: 1600,
    minLitSeconds: 2,
  },

  /**
   * The estate (data/estate.ts): the apprentice's finished jobs wait in the house until sold from the map;
   * after the gate plots are bought and workshops built on them; a courier can carry and sell for you.
   */
  estate: {
    /** How many of the apprentice's jobs the house holds before he has to wait. */
    homeCap: 3,
    /** A workshop's store, at the first level, and how much more each level holds. */
    shopCap: 3,
    capPer: 2,
    /** Per level above the first: faster, better made, dearer. */
    levelSpeed: 0.35,
    levelQuality: 0.04,
    levelValue: 0.15,
    /** What raising a workshop a level costs, as a share of building it (levels 2..5). */
    levelCost: [0.8, 1.6, 3.2, 6.4] as number[],
    /** A plot by the river turns its wheel faster. */
    riverSpeed: 1.25,
    /** How well a workshop works before you have shown its trade at your bench. */
    untaught: 0.3,
    /** Pay day for the workshops and the courier, seconds; with no money they stop (looked at again soon). */
    payEvery: 20,
    retry: 5,
    courier: {
      cost: 3500,
      /** Levels 2..5. */
      upCost: [4000, 9000, 18000, 36000] as number[],
      wage: 100,
      /** Plan pixels per second, and what one trip carries; more per level. */
      speed: 40,
      speedPer: 0.3,
      bag: 3,
      bagPer: 2,
    },
  },

  /** The day after the gate: morning again, then dusk and night in a cycle this long (s). */
  day: 480,

  finale: {
    howlEvery: [4, 9] as [number, number],
    nightBlend: 12,
  },

  /** Autosave interval (seconds of sim time). */
  saveEvery: 15,
};

export type Balance = typeof BALANCE;
