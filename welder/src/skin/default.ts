/**
 * Skin manifest: colours, materials, lights, post-processing. The view reads only this; sim never does.
 * A new skin is a new object of the same shape.
 *
 * Look: a worn, lived-in workshop under warm soft light. Muted warm greys and browns, faded sage paint,
 * rust; shadows lifted, corners darkened by ambient occlusion. The arc, hot metal and sparks are the brights.
 */
const UP = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('up') : null;
const LOOK = typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('look') ?? 'ps2') : 'ps2';

export const SKIN = {
  res: { w: 852, h: 480 },
  /**
   * Retro tricks, all off for the pixel-3D look of the references (low resolution, hard pixels, pixel-art
   * textures, stable geometry). Turn them on for a PlayStation-style wobble.
   */
  ps1: {
    /** Vertex snap grid as a fraction of the render resolution (0 = off, 0.5 = 213x120 grid). */
    snap: 0,
    /** Affine (not perspective-correct) texture mapping. */
    affine: false,
    /** Colour depth per channel after tone mapping. */
    colorBits: 8,
    /** Ordered dithering strength, 0..1. */
    dither: 0,
  },
  /**
   * How far from the PS1: 'ps2' takes the finer textures (256 px tiles, fuller palette) filtered smoothly with
   * mipmaps, and scales the frame up softly; 'ps1' keeps hard texels and hard pixels. `?look=ps1` in the
   * address picks the other one for a side-by-side look.
   */
  look: LOOK === 'ps1'
    ? { texHi: false, texSmooth: false, smoothUpscale: false }
    : { texHi: true, texSmooth: true, smoothUpscale: UP === 'smooth' },
  palette: {
    soot: '#1a1714',
    stone: '#86817a',
    stoneDark: '#6a6258',
    mortar: '#3a342c',
    floor: '#67635d',
    wood: '#706452',
    woodDark: '#4e463c',
    iron: '#4a4a48',
    steel: '#7a7a76',
    steelDark: '#4a4844',
    copper: '#c07838',
    rust: '#8a4a22',
    slag: '#3e3630',
    bead: '#7e828a',
    leather: '#7a6248',
    cloth: '#5a5044',
    paper: '#dccfae',
    paint: '#6e7a5e',
    glassGreen: '#1e3a24',
    acid: '#9ab08a',
    sky: ['#4a5a70', '#22303f', '#0c1018'] as [string, string, string],
    cityWall: '#232832',
    snow: '#c8d4e6',
    water: '#18222e',
    hills: '#1a1f28',
  },
  /** Warm, soft and fairly bright: a lived-in workshop, not a cave. */
  light: {
    // Low fill: corners go properly dark; light comes from the sources and pools around them.
    ambient: { sky: '#6a7896', ground: '#2a2018', intensity: 0.16 },
    window: { color: '#8eaee6', intensity: 6, night: 2.4 },
    lamp: { color: '#ffd29a', intensity: 2.2 },
    stove: { color: '#ff7a30', intensity: 4.2 },
    /** The arc is the brightest thing in the game: it floods the part and the hands with flickering blue-white. */
    arc: { color: '#dceaff', intensity: 34, jitterMM: 1.6 },
    appArc: { color: '#c8dcff', intensity: 1.2 },
  },
  glow: {
    /** Emissive multiplier of hot metal. */
    k: 4.6,
  },
  mask: {
    tint: [0.85, 0.95, 0.95] as [number, number, number],
    shell: [0.006, 0.005, 0.004] as [number, number, number],
  },
  /** Falling snow outside the window. */
  snow: false,
  /** Dust hanging in the light beams. */
  dust: false,
  post: {
    exposure: 1.75,
    vignette: 0.15,
    /** Ambient occlusion strength 0..1 and its reach in metres. */
    ao: 0.75,
    aoRadius: 0.12,
    saturation: 0.9,
    lift: [0.004, 0.005, 0.01] as [number, number, number],
    gain: [1.03, 1.0, 0.95] as [number, number, number],
    glare: 0.3,
    afterColor: [0.55, 0.35, 0.8] as [number, number, number],
    bloomThreshold: 0.95,
    bloom: 1.1,
    /** Depth of field: how far off the focus (as a share of its distance) stays sharp, how fast it then
     *  softens, and the widest blur in render pixels. */
    dofZone: 0.3,
    dofK: 1.4,
    dofMax: 3.2,
    /** Colour fringes at the frame's corners, render pixels. */
    ca: 1.4,
    /** Film grain (only in the shadows). */
    grain: 0.03,
    /** Ink line round the things on the bench, 0..1. */
    outline: 0.96,
  },
};

export type Skin = typeof SKIN;
