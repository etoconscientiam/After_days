import * as THREE from 'three';
import { SKIN } from '../skin/default';
import { PS1 } from './ps1';

/** Render pixels per pixel of the original 240-line picture: sizes tuned in those pixels scale by it. */
export const PX = SKIN.res.h / 240;

const POST_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/**
 * The whole frame goes through here: scene → HDR target at 426×240 → this pass (mask, glare, afterimage,
 * tone mapping, 15-bit colour with ordered dither) → the canvas, which CSS stretches with hard pixels.
 */
const POST_FRAG = `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tAO;
uniform float uAO;
uniform float uSat;
uniform vec3 uLift;
uniform vec3 uGain;
uniform float uBloom;
uniform vec2 uRes;
uniform float uExposure;
uniform float uMaskPos;
uniform float uMaskT;
uniform float uMaskSee;
uniform float uTorch;
uniform float uTorchR;
uniform float uClear;
uniform vec2 uTorchUv;
uniform float uMaskWindow;
uniform float uMaskWear;
uniform vec3 uMaskTint;
uniform vec3 uShell;
uniform float uGlare;
uniform vec2 uArcUv;
uniform float uArcOn;
uniform vec3 uSpots[6];
uniform vec3 uAfterColor;
uniform vec2 uShake;
uniform float uFade;
uniform float uLevels;
uniform float uDither;
uniform float uVignette;
uniform float uGlareMax;
uniform sampler2D tDepth;
uniform sampler2D tFocus;
uniform float uNear;
uniform float uFar;
uniform float uDofZone;
uniform float uDofK;
uniform float uDofMax;
uniform float uCA;
uniform float uGrain;
uniform float uTime;
uniform sampler2D tOutline;
uniform float uOutline;
varying vec2 vUv;

float linD(vec2 uv) {
  float z = texture2D(tDepth, uv).r * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}

float bayer4(vec2 p) {
  vec2 q = mod(p, 4.0);
  int i = int(q.x) + int(q.y) * 4;
  float m[16];
  m[0]=0.;m[1]=8.;m[2]=2.;m[3]=10.;m[4]=12.;m[5]=4.;m[6]=14.;m[7]=6.;
  m[8]=3.;m[9]=11.;m[10]=1.;m[11]=9.;m[12]=15.;m[13]=7.;m[14]=13.;m[15]=5.;
  for (int k = 0; k < 16; k++) if (k == i) return m[k] / 16.0;
  return 0.0;
}

float h21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 pix = floor(vUv * uRes);
  vec2 src = clamp(pix + uShake, vec2(0.0), uRes - 1.0);
  vec2 uvc = (src + 0.5) / uRes;
  vec3 c = texture2D(tScene, uvc).rgb;
  // Depth of field: what lies far off the focus (found on its own, where the eye looks) goes soft. A tap
  // counts only if its own blur reaches this pixel, so a sharp thing in front doesn't smear over the back.
  float dC = min(linD(uvc), 30.0);
  float fD = texture2D(tFocus, vec2(0.5)).r;
  // Up close (the work under the hood) the sharp zone widens, so the seam and its part read whole.
  float zone = uDofZone + 0.35 * (1.0 - smoothstep(0.25, 0.9, fD));
  float coc = clamp((abs(dC - fD) / max(fD, 0.05) - zone) * uDofK, 0.0, 1.0) * uDofMax;
  if (coc > 0.35) {
    vec3 acc = c;
    float wsum = 1.0;
    for (int i = 0; i < 12; i++) {
      float fi = float(i);
      float a = fi * 2.39996;
      float rr = coc * sqrt((fi + 0.5) / 12.0);
      vec2 tuv = uvc + vec2(cos(a), sin(a)) * rr / uRes;
      float dT = min(linD(tuv), 30.0);
      float cT = clamp((abs(dT - fD) / max(fD, 0.05) - zone) * uDofK, 0.0, 1.0) * uDofMax;
      float wgt = dT >= dC - 0.05 ? 1.0 : smoothstep(rr - 0.5, rr + 0.5, cT);
      acc += texture2D(tScene, tuv).rgb * wgt;
      wsum += wgt;
    }
    c = acc / wsum;
  }
  // The lens: colour fringes toward the edges of the frame.
  {
    vec2 qq = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
    vec2 off = (vUv - 0.5) * 2.0 * uCA * dot(qq, qq) / uRes;
    vec3 base = texture2D(tScene, uvc).rgb;
    c.r += texture2D(tScene, uvc + off).r - base.r;
    c.b += texture2D(tScene, uvc - off).b - base.b;
    c = max(c, 0.0);
  }
  // Ink line round the things on the bench (the job, the holder, the hammer): where one of them is the
  // nearest surface and a neighbour is not, or lies well behind it, or turns sharply away.
  if (uOutline > 0.0) {
    vec4 o = texture2D(tOutline, uvc);
    float dS = linD(uvc);
    bool mine = o.r > 0.0 && abs(o.r - dS) < 0.03 * dS + 0.002;
    if (mine) {
      float edge = 0.0;
      for (int k = 0; k < 4; k++) {
        vec2 off = k == 0 ? vec2(1.0, 0.0) : k == 1 ? vec2(-1.0, 0.0) : k == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
        vec2 nuv = uvc + off / uRes;
        vec4 on = texture2D(tOutline, nuv);
        float dN = linD(nuv);
        bool other = !(on.r > 0.0 && abs(on.r - dN) < 0.03 * dN + 0.002);
        if (other && dN > o.r * 1.003 + 0.003) edge = 1.0;
        if (!other && on.r > o.r * 1.12) edge = 1.0;
        if (!other && dot(on.gba, o.gba) < 0.15) edge = max(edge, 0.7);
      }
      // Linear light before tone mapping: the line has to go almost to zero to read near-black.
      c *= 1.0 - edge * uOutline;
    }
  }
  // Ambient occlusion, softened with a small cross blur: corners, creases and contact go dark.
  vec2 tx = 1.0 / uRes;
  vec2 ac = (src + 0.5) / uRes;
  float ao = texture2D(tAO, ac).r * 0.4 + (texture2D(tAO, ac + vec2(tx.x, 0.0)).r + texture2D(tAO, ac - vec2(tx.x, 0.0)).r + texture2D(tAO, ac + vec2(0.0, tx.y)).r + texture2D(tAO, ac - vec2(0.0, tx.y)).r) * 0.15;
  c *= mix(1.0, ao, uAO);
  // Behind the mask the glow round bright things mostly goes (the glass is what cuts it), so the pool under
  // the arc reads instead of a white blot.
  c += texture2D(tBloom, (src + 0.5) / uRes).rgb * uBloom * (1.0 - 0.9 * uMaskPos);
  c *= uExposure;

  float aspect = uRes.x / uRes.y;
  vec2 q = (vUv - 0.5) * vec2(aspect, 1.0);

  // Arc halo (scattering in the eye or in the glass).
  vec2 da = (vUv - uArcUv) * vec2(aspect, 1.0);
  float r2 = dot(da, da);
  float halo = uArcOn * (exp(-r2 * 900.0) * 6.0 + exp(-r2 * 60.0) * 0.6);

  // The mask swings down over the face on its headgear pivot: it comes in from above foreshortened (still
  // turned toward the eye), opens to full height as it lands, and bounces a hair. Its lower edge curves up
  // at the sides like the chin of a real hood, with a thin lit lip. Through its window the world is dark
  // and tinted.
  float yc = mix(1.7, 0.0, uMaskPos);
  float sy = mix(0.45, 1.0, smoothstep(0.2, 1.0, uMaskPos));
  float my = (q.y - yc) / sy;
  float lowEdge = -1.05 + 0.16 * q.x * q.x;
  float covered = step(lowEdge, my) * step(my, 1.05);
  float lip = covered * (1.0 - step(lowEdge + 0.018 / sy, my));
  vec2 w = vec2(0.42 * aspect * uMaskWindow, 0.27 + 0.1 * uMaskWindow);
  // The glass: a rounded window, darker toward its rim (the eye sits deep in the hood).
  float rr = 0.07;
  vec2 wq = abs(vec2(q.x, my)) - (w - rr);
  float wd = length(max(wq, 0.0)) + min(max(wq.x, wq.y), 0.0) - rr;
  float inWin = step(wd, 0.0);
  float rim = smoothstep(0.0, -0.16, wd);
  // The glass is old: in whole screen pixels fixed to the glass (they ride with it as the mask drops), a
  // milky wear that thickens toward the rim, fine scratches catching light, and specks of dust.
  vec2 gp = floor(vec2(q.x, my) * uRes.y);
  float edge = 1.0 - smoothstep(0.0, -0.12, wd);
  float deep = 1.0 - smoothstep(0.0, -0.26, wd);
  float patchy = vn(gp * 0.035) * 0.6 + vn(gp * 0.11 + 7.0) * 0.4;
  vec2 s1 = mat2(0.93, 0.37, -0.37, 0.93) * gp;
  vec2 s2 = mat2(0.8, -0.6, 0.6, 0.8) * gp;
  float scr = smoothstep(0.86, 0.97, vn(vec2(s1.x * 0.04, s1.y * 0.7))) * step(0.7, vn(gp * 0.05 + 3.0))
            + smoothstep(0.88, 0.98, vn(vec2(s2.x * 0.03, s2.y * 0.8) + 11.0)) * step(0.74, vn(gp * 0.045 + 9.0));
  float wear = (edge * (0.35 + 0.65 * patchy) + scr * (0.12 + 0.88 * deep) * 0.6) * uMaskWear;
  float dust = max(step(0.9988 - 0.006 * deep, h21(gp + 17.0)), step(0.9992 - 0.005 * deep, h21(floor(gp * 0.5) + 31.0)) * 0.8);
  dust *= step(0.15, uMaskWear) * min(1.0, uMaskWear * 1.6);
  float lumc = dot(c, vec3(0.3, 0.6, 0.1));
  lumc = lumc / (1.0 + lumc);
  vec3 haze = vec3(0.9, 1.0, 0.92) * wear * (0.012 + 0.03 * lumc + 0.08 * halo) + dust * halo * 0.08;
  // Vignette: the eye sits deep in the hood, the rim of the window falls off into its dark.
  float gv = mix(mix(0.5, 0.12, uMaskWear), 1.0, rim * rim) * (1.0 - (0.2 + 0.35 * uMaskWear) * deep * deep);
  // Through the glass: the arc and hot metal at the glass's transmission, plus a dim, compressed view of the
  // rest so the work stays readable (a lighter glass shows more of it).
  // What the arc lights up is held back hard (that is what the glass is for): the room seen through it is
  // compressed by its own brightness, so a lit plate stays dim while the dark corners keep their shape; only
  // the arc itself and white-hot metal come through, at the glass's transmission.
  float cl = dot(c, vec3(0.3, 0.6, 0.1));
  vec3 dimmed = c / (1.0 + 5.0 * cl) * 1.25;
  // Only what is really bright gets through at all (the arc, the pool, hot metal, the glowing chalk); a
  // surface the lamp lights stays black behind the glass.
  float pass = smoothstep(1.2, 3.5, cl);
  // A little lamp on the hood: a soft pool round where the rod points, so the joint can be found with the
  // glass down before the arc is struck (it fades while the arc burns: the arc lights the work then).
  vec2 dt2 = (vUv - uTorchUv) * vec2(aspect, 1.0);
  float tr2 = dot(dt2, dt2) / (uTorchR * uTorchR);
  float torch = uTorch * (exp(-tr2 * 22.0) * 0.85 + exp(-tr2 * 4.0) * 0.15);
  vec3 torchSeen = c / (1.0 + 0.8 * cl) * torch * 0.55 * sqrt(uTorchR);
  vec3 seen = (((c * pass + halo * 0.2) * uMaskT + dimmed * uMaskSee + torchSeen) * gv * (1.0 - 0.6 * dust) + haze * (1.0 - 0.5 * dust)) * uMaskTint;
  // A self-darkening glass is clear until the arc strikes.
  seen = mix(seen, c * 0.8 * uMaskTint, uClear);
  vec3 world = c + halo * (0.6 + 1.2 * uGlare);
  c = mix(world, mix(uShell + lip * vec3(0.05, 0.045, 0.04), seen, inWin), covered);

  // Blinding white when the arc is watched bare-eyed.
  // Bare-eyed arc: the picture blows out toward blue-white but stays readable.
  c = c * (1.0 + uGlare * 1.6) + vec3(0.85, 0.92, 1.0) * uGlare * uGlareMax;

  c = aces(c);
  c = pow(c, vec3(1.0 / 2.2));
  // Grade: a little less saturation, lifted warm shadows, warm highlights.
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(lum), c, uSat);
  c = c * uGain + uLift * (1.0 - c);

  // Afterimage: a stain on the retina that stays where the arc was on screen.
  // Afterimages: small stains left on the eye where the arc was, fading on their own.
  for (int i = 0; i < 6; i++) {
    vec3 s = uSpots[i];
    if (s.z <= 0.002) continue;
    float d = length((vUv - s.xy) * vec2(aspect, 1.0));
    // A stain shows where the arc WAS: over the burning arc itself the arc outshines it.
    float over = uArcOn > 0.0 ? 1.0 - smoothstep(0.1, 0.03, length((vUv - uArcUv) * vec2(aspect, 1.0))) : 1.0;
    float core = s.z * over * smoothstep(0.04, 0.01, d);
    float rim = s.z * 0.5 * smoothstep(0.05, 0.03, d) * (1.0 - smoothstep(0.03, 0.02, d));
    c = mix(c, uAfterColor * 0.55 + c * 0.15, min(1.0, core * 1.1));
    c += vec3(0.3, 0.42, 0.18) * rim;
  }

  float vig = 1.0 - uVignette * dot(q, q) * 1.2;
  c *= vig;
  // Film grain, only in the shadows (none on the work or the seam).
  float gl = dot(c, vec3(0.3, 0.6, 0.1));
  float gn = fract(sin(dot(pix + fract(uTime * 7.31) * vec2(97.0, 61.0), vec2(12.9898, 78.233))) * 43758.5453);
  c += (gn - 0.5) * uGrain * (1.0 - smoothstep(0.04, 0.22, gl));
  c *= 1.0 - uFade;

  float d = (bayer4(pix) - 0.5) * uDither;
  c = floor(c * uLevels + 0.5 + d) / uLevels;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

const BRIGHT_FRAG = `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 c = vec3(0.0);
  c += texture2D(tSrc, vUv + uTexel * vec2(-0.5, -0.5)).rgb;
  c += texture2D(tSrc, vUv + uTexel * vec2(0.5, -0.5)).rgb;
  c += texture2D(tSrc, vUv + uTexel * vec2(-0.5, 0.5)).rgb;
  c += texture2D(tSrc, vUv + uTexel * vec2(0.5, 0.5)).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  gl_FragColor = vec4(c * max(0.0, l - uThreshold) / max(l, 1e-4), 1.0);
}`;

/**
 * Crease ambient occlusion from depth alone: for pairs of opposite samples, a pixel deeper than the average of
 * its neighbours sits in a corner or a crease. Slopes cancel out; silhouettes fade out by distance.
 */
const AO_FRAG = `
uniform sampler2D tDepth;
uniform vec2 uRes;
uniform float uNear;
uniform float uFar;
uniform float uProj;
uniform float uRadius;
varying vec2 vUv;
float lin(vec2 uv) {
  float z = texture2D(tDepth, uv).r * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}
void main() {
  float d0 = lin(vUv);
  if (d0 > 20.0) { gl_FragColor = vec4(1.0); return; }
  float rpx = clamp(uRadius * uProj / d0, 2.0, 22.0 * uRes.y / 240.0);
  float rot = fract(sin(dot(floor(vUv * uRes), vec2(12.9898, 78.233))) * 43758.5453) * 3.1416;
  float occ = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float a = rot + fi * 0.3927;
    float rr = rpx * (0.35 + 0.65 * fract(fi * 0.618 + 0.3));
    vec2 off = vec2(cos(a), sin(a)) * rr / uRes;
    float dA = lin(vUv + off), dB = lin(vUv - off);
    float crease = d0 - 0.5 * (dA + dB);
    float fall = 1.0 - smoothstep(uRadius, uRadius * 2.5, max(d0 - dA, d0 - dB));
    occ += clamp(crease / (uRadius * 0.35), 0.0, 1.0) * fall;
  }
  gl_FragColor = vec4(vec3(1.0 - occ / 8.0), 1.0);
}`;

/** Where the eye looks: the depth there, eased toward over a moment (the eye takes time to refocus). */
const FOCUS_FRAG = `
uniform sampler2D tDepth;
uniform sampler2D tPrev;
uniform vec2 uAt;
uniform float uNear;
uniform float uFar;
uniform float uK;
varying vec2 vUv;
float lin(vec2 uv) {
  float z = texture2D(tDepth, uv).r * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
}
void main() {
  float d = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) d += min(lin(uAt + vec2(float(i), float(j)) * 0.03), 30.0);
  d /= 9.0;
  float p = texture2D(tPrev, vec2(0.5)).r;
  gl_FragColor = vec4(p <= 0.0 ? d : mix(p, d, uK), 0.0, 0.0, 1.0);
}`;

const BLUR_FRAG = `
uniform sampler2D tSrc;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 0.227;
  c += texture2D(tSrc, vUv + uDir * 1.38).rgb * 0.316;
  c += texture2D(tSrc, vUv - uDir * 1.38).rgb * 0.316;
  c += texture2D(tSrc, vUv + uDir * 3.23).rgb * 0.07;
  c += texture2D(tSrc, vUv - uDir * 3.23).rgb * 0.07;
  gl_FragColor = vec4(c, 1.0);
}`;

export class LowRes {
  readonly renderer: THREE.WebGLRenderer;
  readonly rt: THREE.WebGLRenderTarget;
  readonly w = SKIN.res.w;
  readonly h = SKIN.res.h;
  readonly post: THREE.ShaderMaterial;
  private postScene = new THREE.Scene();
  private postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  /** Bloom at half resolution: bright pass, then a separable blur, twice. */
  private blurA: THREE.WebGLRenderTarget;
  private blurB: THREE.WebGLRenderTarget;
  private bright: THREE.ShaderMaterial;
  private blur: THREE.ShaderMaterial;
  private passScene = new THREE.Scene();
  private passMesh: THREE.Mesh;
  private aoRT: THREE.WebGLRenderTarget;
  private ao: THREE.ShaderMaterial;
  private focusRT: THREE.WebGLRenderTarget[];
  private focus: THREE.ShaderMaterial;
  private focusI = 0;
  /** What gets the ink line: these subtrees (minus `outlineSkip`), drawn again into a buffer of depth and normal. */
  readonly outlineRoots: THREE.Object3D[] = [];
  readonly outlineSkip = new Set<THREE.Object3D>();
  private outlineRT: THREE.WebGLRenderTarget;
  private outlineMat: THREE.ShaderMaterial;
  private lastT = 0;
  /** Where on the screen the eye looks (0..1), for the focus. */
  readonly focusAt = new THREE.Vector2(0.5, 0.5);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.w, this.h, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = false;
    this.rt = new THREE.WebGLRenderTarget(this.w, this.h, {
      type: THREE.HalfFloatType,
      // Linear, so the blur's taps between pixels come out smooth; pixel centres still read exact.
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      generateMipmaps: false,
    });
    this.rt.depthTexture = new THREE.DepthTexture(this.w, this.h);
    this.aoRT = new THREE.WebGLRenderTarget(this.w, this.h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false });
    this.ao = new THREE.ShaderMaterial({
      vertexShader: POST_VERT,
      fragmentShader: AO_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDepth: { value: this.rt.depthTexture },
        uRes: { value: new THREE.Vector2(this.w, this.h) },
        uNear: { value: 0.015 },
        uFar: { value: 90 },
        uProj: { value: 200 },
        uRadius: { value: SKIN.post.aoRadius },
      },
    });
    this.outlineRT = new THREE.WebGLRenderTarget(this.w, this.h, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true, generateMipmaps: false });
    this.outlineMat = new THREE.ShaderMaterial({
      uniforms: { uSnapRes: SKIN.ps1.snap > 0 ? PS1.snapRes : { value: new THREE.Vector2(0, 0) } },
      vertexShader: `
        uniform vec2 uSnapRes;
        varying float vD;
        varying vec3 vN;
        void main() {
          // Instanced things (drops, spatter, pores) are unit shapes placed by their instance matrix: without
          // it every instance is a metre-wide ghost round the part, and its edges cut lines across the frame.
          vec4 p = vec4(position, 1.0);
          vec3 n = normal;
          #ifdef USE_INSTANCING
            p = instanceMatrix * p;
            n = mat3(instanceMatrix) * n;
          #endif
          vec4 mv = modelViewMatrix * p;
          vD = -mv.z;
          vN = normalize(normalMatrix * n);
          gl_Position = projectionMatrix * mv;
          // Snap like the lit pass (ps1.ts), so the ink sits on the same wobbly silhouette and does not split.
          if (uSnapRes.x > 0.0) {
            vec2 ndc = gl_Position.xy / gl_Position.w;
            ndc = floor(ndc * uSnapRes + 0.5) / uSnapRes;
            gl_Position.xy = ndc * gl_Position.w;
          }
        }`,
      fragmentShader: `
        varying float vD;
        varying vec3 vN;
        void main() { gl_FragColor = vec4(vD, normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0)); }`,
      side: THREE.DoubleSide,
    });
    const one = { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false };
    this.focusRT = [new THREE.WebGLRenderTarget(1, 1, one), new THREE.WebGLRenderTarget(1, 1, one)];
    this.focus = new THREE.ShaderMaterial({
      vertexShader: POST_VERT,
      fragmentShader: FOCUS_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDepth: { value: this.rt.depthTexture },
        tPrev: { value: this.focusRT[1].texture },
        uAt: { value: this.focusAt },
        uNear: { value: 0.015 },
        uFar: { value: 90 },
        uK: { value: 0.1 },
      },
    });
    const half = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false };
    this.blurA = new THREE.WebGLRenderTarget(Math.ceil(this.w / 2), Math.ceil(this.h / 2), half);
    this.blurB = new THREE.WebGLRenderTarget(Math.ceil(this.w / 2), Math.ceil(this.h / 2), half);
    this.bright = new THREE.ShaderMaterial({
      vertexShader: POST_VERT,
      fragmentShader: BRIGHT_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: { tSrc: { value: this.rt.texture }, uTexel: { value: new THREE.Vector2(1 / this.w, 1 / this.h) }, uThreshold: { value: SKIN.post.bloomThreshold } },
    });
    this.blur = new THREE.ShaderMaterial({
      vertexShader: POST_VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    });
    this.post = new THREE.ShaderMaterial({
      vertexShader: POST_VERT,
      fragmentShader: POST_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tScene: { value: this.rt.texture },
        tBloom: { value: this.blurA.texture },
        tAO: { value: this.aoRT.texture },
        uAO: { value: SKIN.post.ao },
        uSat: { value: SKIN.post.saturation },
        uLift: { value: new THREE.Vector3(...SKIN.post.lift) },
        uGain: { value: new THREE.Vector3(...SKIN.post.gain) },
        uBloom: { value: SKIN.post.bloom },
        uRes: { value: new THREE.Vector2(this.w, this.h) },
        uExposure: { value: SKIN.post.exposure },
        uMaskPos: { value: 0 },
        uMaskT: { value: 0.02 },
        uMaskSee: { value: 0.2 },
        uTorch: { value: 0 },
        uTorchR: { value: 1 },
        uClear: { value: 0 },
        uTorchUv: { value: new THREE.Vector2(0.5, 0.5) },
        uMaskWindow: { value: 0.7 },
        uMaskWear: { value: 1 },
        uMaskTint: { value: new THREE.Vector3(...SKIN.mask.tint) },
        uShell: { value: new THREE.Vector3(...SKIN.mask.shell) },
        uGlare: { value: 0 },
        uGlareMax: { value: SKIN.post.glare },
        uArcUv: { value: new THREE.Vector2(0.5, 0.5) },
        uArcOn: { value: 0 },
        uSpots: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
        uAfterColor: { value: new THREE.Vector3(...SKIN.post.afterColor) },
        uShake: { value: new THREE.Vector2(0, 0) },
        uFade: { value: 0 },
        uLevels: { value: Math.pow(2, SKIN.ps1.colorBits) - 1 },
        uDither: { value: SKIN.ps1.dither },
        uVignette: { value: SKIN.post.vignette },
        tDepth: { value: this.rt.depthTexture },
        tFocus: { value: this.focusRT[0].texture },
        uNear: { value: 0.015 },
        uFar: { value: 90 },
        uDofZone: { value: SKIN.post.dofZone },
        uDofK: { value: SKIN.post.dofK },
        uDofMax: { value: SKIN.post.dofMax * PX },
        uCA: { value: SKIN.post.ca * PX },
        uGrain: { value: SKIN.post.grain },
        uTime: { value: 0 },
        tOutline: { value: null },
        uOutline: { value: SKIN.post.outline },
      },
    });
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    const m = new THREE.Mesh(tri, this.post);
    m.frustumCulled = false;
    this.postScene.add(m);
    this.passMesh = new THREE.Mesh(tri, this.bright);
    this.passMesh.frustumCulled = false;
    this.passScene.add(this.passMesh);
  }

  get u() {
    return this.post.uniforms;
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.info.reset();
    this.renderer.setRenderTarget(this.rt);
    this.renderer.render(scene, camera);
    const r = this.renderer;
    // Ambient occlusion from the depth of this frame.
    const pc = camera as THREE.PerspectiveCamera;
    this.ao.uniforms.uNear.value = pc.near;
    this.ao.uniforms.uFar.value = pc.far;
    this.ao.uniforms.uProj.value = this.h / 2 / Math.tan(THREE.MathUtils.degToRad(pc.fov / 2));
    this.passMesh.material = this.ao;
    r.setRenderTarget(this.aoRT);
    r.render(this.passScene, this.postCam);
    // Focus: the depth where the eye looks, eased.
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, Math.max(0, now - this.lastT));
    this.lastT = now;
    const a = this.focusRT[this.focusI], b = this.focusRT[1 - this.focusI];
    this.focus.uniforms.tPrev.value = b.texture;
    this.focus.uniforms.uNear.value = pc.near;
    this.focus.uniforms.uFar.value = pc.far;
    this.focus.uniforms.uK.value = 1 - Math.exp(-dt * 6);
    this.passMesh.material = this.focus;
    r.setRenderTarget(a);
    r.render(this.passScene, this.postCam);
    this.post.uniforms.tFocus.value = a.texture;
    this.focusI = 1 - this.focusI;
    this.post.uniforms.uNear.value = pc.near;
    this.post.uniforms.uFar.value = pc.far;
    this.post.uniforms.uTime.value = now;
    // Bloom.
    const bw = this.blurA.width, bh = this.blurA.height;
    this.passMesh.material = this.bright;
    r.setRenderTarget(this.blurA);
    r.render(this.passScene, this.postCam);
    this.passMesh.material = this.blur;
    for (let i = 0; i < 2; i++) {
      this.blur.uniforms.tSrc.value = this.blurA.texture;
      this.blur.uniforms.uDir.value.set(((1 + i) * PX) / bw, 0);
      r.setRenderTarget(this.blurB);
      r.render(this.passScene, this.postCam);
      this.blur.uniforms.tSrc.value = this.blurB.texture;
      this.blur.uniforms.uDir.value.set(0, ((1 + i) * PX) / bh);
      r.setRenderTarget(this.blurA);
      r.render(this.passScene, this.postCam);
    }
    this.renderOutline(scene, camera);
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCam);
  }

  /** Depth and normal of the outlined things only (layer 1), for the ink line in the last pass. */
  private renderOutline(scene: THREE.Scene, camera: THREE.Camera): void {
    const on = this.outlineRoots.length > 0 && SKIN.post.outline > 0;
    this.post.uniforms.tOutline.value = this.outlineRT.texture;
    this.post.uniforms.uOutline.value = on ? SKIN.post.outline : 0;
    if (!on) return;
    const skip = this.outlineSkip;
    const mark = (o: THREE.Object3D, inSkip: boolean) => {
      const sk = inSkip || skip.has(o);
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        const mat = m.material as THREE.Material;
        if (!sk && o.visible && !mat.transparent && mat.blending !== THREE.AdditiveBlending) o.layers.enable(1);
        else o.layers.disable(1);
      }
      for (const c of o.children) mark(c, sk);
    };
    for (const r of this.outlineRoots) mark(r, false);
    const r = this.renderer;
    const mask = camera.layers.mask;
    const bg = scene.background, fog = scene.fog, ov = scene.overrideMaterial;
    const cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    camera.layers.set(1);
    scene.background = null;
    scene.fog = null;
    scene.overrideMaterial = this.outlineMat;
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.outlineRT);
    r.clear();
    r.render(scene, camera);
    camera.layers.mask = mask;
    scene.background = bg;
    scene.fog = fog;
    scene.overrideMaterial = ov;
    r.setClearColor(cc, ca);
  }
}
