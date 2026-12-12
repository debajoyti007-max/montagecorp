import { QUALITY_PRESETS, THEME_PRESETS } from '../data/constants.ts';
import type { QualityPreference, QualityTier, ThemeId, ThemePreset } from '../types/portal.ts';

export interface StageHudRefs {
  frameCounter?: HTMLElement | null;
  scrubberFill?: HTMLElement | null;
  scrubberTrack?: HTMLElement | null;
  scrollBtn?: HTMLElement | null;
  scrollBtnText?: HTMLElement | null;
}

export interface StageStatusSnapshot {
  qualityPref: QualityPreference;
  activeQuality: QualityTier;
  backend: 'webgl' | 'canvas2d';
}

const DEFAULT_STAGE_IMAGE_URL = '/assets/gaming-stage-4k.webp';

const STAGE_VERT_SRC = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const STAGE_FRAG_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D uTexFull;
uniform float uHasTexture;
uniform float uQuality;
uniform float uTexAspect;
uniform vec2 uTexelSize;
uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uMouse;
uniform float uScroll;
uniform float uAspect;
uniform vec3 uAccentColor;
uniform vec3 uSecondaryColor;
varying vec2 vUv;

float igNoise(vec2 coord) {
  return fract(52.9829189 * fract(dot(coord, vec2(0.06711056, 0.00583715))));
}

float triDither(vec2 coord) {
  return (igNoise(coord) + igNoise(coord + vec2(37.0, 17.0)) - 1.0) / 255.0;
}

vec2 getCoverUv(vec2 uv, float viewAspect, float texAspect) {
  vec2 centered = uv - 0.5;
  if (viewAspect > texAspect) {
    centered.y *= texAspect / max(viewAspect, 0.001);
  } else {
    centered.x *= viewAspect / max(texAspect, 0.001);
  }
  return centered + 0.5;
}

void main() {
  vec3 col = mix(vec3(0.015, 0.012, 0.040), vec3(0.004, 0.004, 0.014), vUv.y);

  if (uHasTexture > 0.5) {
    vec2 baseUv = getCoverUv(vUv, uAspect, uTexAspect);
    vec2 focalCenter = uAspect < 1.0 ? vec2(0.50, 0.45) : vec2(0.50, 0.48);
    vec2 parallaxShift = vec2(-uMouse.x, uMouse.y) * 0.004;
    if (uQuality > 0.5) {
      vec4 probe = texture2D(uTexFull, clamp(baseUv, vec2(0.002), vec2(0.998)));
      float luma = dot(probe.rgb, vec3(0.299, 0.587, 0.114));
      float depthWeight = smoothstep(0.08, 0.85, luma * 0.8);
      parallaxShift = vec2(-uMouse.x, uMouse.y) * (depthWeight * 0.009 - 0.002);
    }
    float zoomScale = 0.96 - uScroll * 0.035;
    vec2 uv = clamp((baseUv - focalCenter) * zoomScale + focalCenter + parallaxShift, vec2(0.002), vec2(0.998));

    vec3 center = texture2D(uTexFull, uv).rgb;
    if (uQuality > 1.5) {
      vec3 n1 = texture2D(uTexFull, uv + vec2(uTexelSize.x, 0.0)).rgb;
      vec3 n2 = texture2D(uTexFull, uv - vec2(uTexelSize.x, 0.0)).rgb;
      vec3 n3 = texture2D(uTexFull, uv + vec2(0.0, uTexelSize.y)).rgb;
      vec3 n4 = texture2D(uTexFull, uv - vec2(0.0, uTexelSize.y)).rgb;
      vec3 blur = (n1 + n2 + n3 + n4) * 0.25;
      col = clamp(center + (center - blur) * 0.42, 0.0, 1.0);
    } else {
      col = center;
    }

    // Center readability attenuation: keeps cards and typography razor-sharp while sides stay vivid
    float centerColumn = exp(-pow((vUv.x - 0.5) * 1.95, 2.0));
    col *= mix(1.0, 0.72, centerColumn * (1.0 - vUv.y * 0.25));

    // Kinetic gaming motion ribbons, horizon pulse, and interactive cursor ambiance
    if (uQuality > 0.5) {
      vec2 waveUv = vec2(vUv.x * uAspect, vUv.y);
      float tFlow = uTime * 0.42 + uScroll * 1.8;

      // Primary flowing stealth energy ribbon
      float curveA = 0.58 + 0.085 * sin(waveUv.x * 2.1 - tFlow) + 0.035 * cos(waveUv.x * 4.3 + tFlow * 0.7);
      float ribbonA = exp(-abs(vUv.y - curveA) * 18.0) * (0.45 + 0.55 * smoothstep(0.15, 0.9, abs(vUv.x - 0.5) * 1.4));

      // Secondary counter-drifting kinetic wave
      float curveB = 0.42 + 0.075 * cos(waveUv.x * 1.8 + tFlow * 0.85) + 0.025 * sin(waveUv.x * 5.2 - tFlow * 1.2);
      float ribbonB = exp(-abs(vUv.y - curveB) * 22.0) * (0.35 + 0.65 * (1.0 - vUv.y));

      col += uAccentColor * ribbonA * 0.085;
      col += uSecondaryColor * ribbonB * 0.075;

      // Traveling cyber pulse wave upward across stealth deck
      float scanBand = sin(vUv.y * 14.0 - uTime * 1.25 - uScroll * 4.0) * 0.5 + 0.5;
      float floorMask = smoothstep(0.55, 0.05, vUv.y);
      col += mix(uAccentColor, uSecondaryColor, 0.4) * pow(scanBand, 6.0) * floorMask * 0.045;

      // Subtle reactive pointer aura
      vec2 mouseUv = vec2(0.5 + uMouse.x * 0.35, 0.5 - uMouse.y * 0.35);
      float mouseDist = length((vUv - mouseUv) * vec2(uAspect, 1.0));
      col += uAccentColor * exp(-mouseDist * 3.2) * 0.048;

      // Crisp micro-sparkle shimmer only on edge rim highlights
      float peak = max(col.r, max(col.g, col.b));
      float shimmer = 0.5 + 0.5 * sin(uTime * 2.6 + uv.x * 22.0 + uv.y * 16.0);
      col += col * smoothstep(0.45, 0.92, peak) * shimmer * 0.08;
    }

    col = pow(col, vec3(1.03)) * 0.96;
  }

  col *= (1.0 - smoothstep(0.12, 0.65, uScroll) * 0.24);
  col = clamp(col + triDither(gl_FragCoord.xy), 0.0, 1.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

const PARTICLE_VERT_SRC = `
attribute vec2 aSeed;
attribute vec4 aMeta;
uniform float uTime;
uniform float uScroll;
uniform vec2 uMouse;
uniform float uDpr;
uniform float uAspect;
varying vec3 vMeta;
varying float vAlpha;
void main() {
  float life = fract(aSeed.y + uTime * aMeta.x + uScroll * (0.14 + aMeta.x * 2.5));
  float y = life * 2.2 - 1.1;
  float sway = sin(uTime * 0.55 + aMeta.w + life * 4.0) * 0.045;
  float depthFactor = mix(0.015, 0.055, aMeta.z);
  float x = aSeed.x + sway - uMouse.x * depthFactor / max(uAspect, 0.7);
  y += uMouse.y * depthFactor * 0.65;
  float edgeFade = smoothstep(0.0, 0.14, life) * (1.0 - smoothstep(0.84, 1.0, life));
  vAlpha = edgeFade * mix(0.50, 0.68, aMeta.z);
  vMeta = vec3(aMeta.z, aMeta.w + uTime * (0.45 + aMeta.x * 8.0), aMeta.y);
  gl_Position = vec4(x, y, 0.0, 1.0);
  gl_PointSize = aMeta.y * uDpr;
}
`;

const PARTICLE_FRAG_SRC = `
precision mediump float;
uniform vec3 uAccentColor;
uniform vec3 uSecondaryColor;
varying vec3 vMeta;
varying float vAlpha;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float alpha = 0.0;
  vec3 tint = mix(uAccentColor, uSecondaryColor, 0.25 + 0.25 * sin(vMeta.y * 0.5));
  if (vMeta.x < 0.5) {
    float d = length(p) * 2.0;
    if (d > 1.0) discard;
    float core = exp(-d * d * 7.5);
    float halo = smoothstep(1.0, 0.15, d) * 0.42;
    alpha = (core * 0.85 + halo) * vAlpha;
    tint = mix(tint, vec3(1.0), core * 0.55);
  } else {
    float c = cos(vMeta.y);
    float s = sin(vMeta.y);
    vec2 rp = vec2(p.x * c - p.y * s, p.x * s + p.y * c) * 2.0;
    float facet = abs(rp.x) * 1.45 + abs(rp.y) * 0.72;
    if (facet > 0.92) discard;
    float shimmer = smoothstep(0.92, 0.08, facet);
    float glint = exp(-facet * 4.5);
    alpha = (shimmer * 0.52 + glint * 0.7) * vAlpha;
    tint = mix(tint, vec3(1.0), glint * 0.75 + 0.15);
  }
  gl_FragColor = vec4(tint, alpha);
}
`;

export function detectHardwareQualityTier(): QualityTier {
  if (typeof window === 'undefined') return 'balanced';
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  const mem = nav.deviceMemory ?? 8;
  const cores = nav.hardwareConcurrency ?? 8;
  const saveData = Boolean(nav.connection?.saveData);
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;

  if (saveData || mem <= 2 || cores <= 2) return 'eco';
  if (mem <= 4 || cores <= 4 || coarse || window.innerWidth <= 768) return 'balanced';
  return 'high';
}

export function resolveThemePreset(themeId: ThemeId): ThemePreset {
  return THEME_PRESETS.find((t) => t.id === themeId) ?? THEME_PRESETS[0];
}

export function applyThemeCssTokens(themeId: ThemeId): ThemePreset {
  const preset = resolveThemePreset(themeId);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = preset.id;
    root.style.setProperty('--accent', preset.accent);
    root.style.setProperty('--accent-strong', preset.accentStrong);
    root.style.setProperty('--accent-secondary', preset.accentSecondary);
    root.style.setProperty('--grid-color', preset.gridColor);
    root.style.setProperty('--glow-color', preset.glowColor);
    root.style.setProperty('--accent-glow', preset.glowColor);
    root.style.setProperty('--accent-soft', preset.softColor);
    root.style.setProperty('--accent-rim', preset.rimColor);
    root.style.setProperty('--accent-border', preset.rimColor);
    root.style.setProperty('--btn-ink', preset.btnInk);
  }
  return preset;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function linkProgram(gl: WebGLRenderingContext, vsSource: string, fsSource: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function isPow2(v: number): boolean {
  return v > 0 && (v & (v - 1)) === 0;
}

export class StageEngine {
  private webglCanvas: HTMLCanvasElement | null = null;
  private fallbackCanvas: HTMLCanvasElement | null = null;
  private hudRefs: StageHudRefs = {};
  private statusListeners = new Set<(snap: StageStatusSnapshot) => void>();

  private theme: ThemePreset = THEME_PRESETS[0];
  private qualityPref: QualityPreference = 'auto';
  private activeQuality: QualityTier = 'balanced';
  private backend: 'webgl' | 'canvas2d' = 'canvas2d';

  private viewW = 1280;
  private viewH = 720;
  private dpr = 1;
  private targetMouseX = 0;
  private targetMouseY = 0;
  private mouseX = 0;
  private mouseY = 0;
  private targetProgress = 0;
  private currentProgress = 0;
  private prefersReducedMotion = false;

  private activeImage: HTMLImageElement | null = null;
  private imageLoadSeq = 0;

  private gl: WebGLRenderingContext | null = null;
  private isWebGL2 = false;
  private stageProg: WebGLProgram | null = null;
  private particleProg: WebGLProgram | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private particleBuf: WebGLBuffer | null = null;
  private emptyTex: WebGLTexture | null = null;
  private customTex: WebGLTexture | null = null;
  private texW = 1;
  private texH = 1;

  private stageLocs: Record<string, WebGLUniformLocation | null> = {};
  private partLocs: Record<string, WebGLUniformLocation | null> = {};
  private stageAttrPos = -1;
  private partAttrSeed = -1;
  private partAttrMeta = -1;

  private fallbackCtx: CanvasRenderingContext2D | null = null;
  private fallbackParticles = Array.from({ length: QUALITY_PRESETS.high.fallbackParticles }, () => ({
    x: Math.random(),
    y: Math.random(),
    vx: (Math.random() - 0.5) * 0.0008,
    vy: -0.0004 - Math.random() * 0.0009,
    r: 1.4 + Math.random() * 2.4,
    a: 0.24 + Math.random() * 0.52
  }));

  private rafId = 0;
  private lastTime = 0;
  private lastEcoDraw = 0;
  private fpsFrames = 0;
  private fpsTimeSum = 0;
  private warmupUntil = 0;
  private mounted = false;
  private cleanupFns: Array<() => void> = [];

  constructor(initialTheme: ThemeId, initialQualityPref: QualityPreference) {
    this.theme = resolveThemePreset(initialTheme);
    this.qualityPref = initialQualityPref;
    this.activeQuality = initialQualityPref === 'auto' ? detectHardwareQualityTier() : initialQualityPref;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.quality = this.activeQuality;
    }
  }

  public getSnapshot(): StageStatusSnapshot {
    return {
      qualityPref: this.qualityPref,
      activeQuality: this.activeQuality,
      backend: this.backend
    };
  }

  public subscribe(listener: (snap: StageStatusSnapshot) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private emitStatus(): void {
    const snap = this.getSnapshot();
    this.statusListeners.forEach((fn) => fn(snap));
  }

  public registerHudRefs(refs: StageHudRefs): void {
    this.hudRefs = refs;
    this.updateHudDom();
  }

  public setTheme(themeId: ThemeId): void {
    this.theme = resolveThemePreset(themeId);
    if (this.prefersReducedMotion) {
      this.renderStatic();
    }
  }

  public setQualityPreference(pref: QualityPreference): void {
    this.qualityPref = pref;
    const nextTier = pref === 'auto' ? detectHardwareQualityTier() : pref;
    this.applyActiveQuality(nextTier);
  }

  private applyActiveQuality(tier: QualityTier): void {
    this.activeQuality = tier;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.quality = tier;
    }
    this.resize();
    this.updateHudDom();
    this.emitStatus();
    if (this.prefersReducedMotion) {
      this.renderStatic();
    }
  }

  public syncScrollMetrics(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    this.targetProgress = maxScroll > 0 ? Math.min(Math.max(window.scrollY / maxScroll, 0), 1) : 0;
    if (this.prefersReducedMotion) {
      this.currentProgress = this.targetProgress;
      this.renderStatic();
    }
  }

  public scrollToRatio(ratio: number, smooth: boolean): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const clamped = Math.min(Math.max(ratio, 0), 1);
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo({ top: clamped * maxScroll, behavior: smooth ? 'smooth' : 'auto' });
  }

  public toggleTopBottom(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo({ top: this.currentProgress > 0.88 ? 0 : maxScroll, behavior: 'smooth' });
  }

  private loadImageSource(src: string): void {
    const seq = ++this.imageLoadSeq;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!this.mounted || seq !== this.imageLoadSeq) return;
      this.activeImage = img;
      this.uploadWebGLTexture(img);
      this.emitStatus();
      if (this.prefersReducedMotion) this.renderStatic();
    };
    img.src = src;
  }

  private loadDefaultStageImage(): void {
    this.loadImageSource(DEFAULT_STAGE_IMAGE_URL);
  }

  private showCanvasLayer(): void {
    if (this.backend === 'webgl') {
      if (this.webglCanvas) this.webglCanvas.style.display = 'block';
      if (this.fallbackCanvas) this.fallbackCanvas.style.display = 'none';
    } else {
      if (this.webglCanvas) this.webglCanvas.style.display = 'none';
      if (this.fallbackCanvas) this.fallbackCanvas.style.display = 'block';
    }
  }

  public mount(
    webglCanvas: HTMLCanvasElement,
    fallbackCanvas: HTMLCanvasElement
  ): () => void {
    if (this.mounted) return () => {};
    this.mounted = true;
    this.webglCanvas = webglCanvas;
    this.fallbackCanvas = fallbackCanvas;

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    this.prefersReducedMotion = motionQuery?.matches ?? false;

    if (!this.initWebGL(webglCanvas)) {
      this.initFallback(fallbackCanvas);
    } else if (this.activeImage) {
      this.uploadWebGLTexture(this.activeImage);
    }
    if (!this.activeImage) {
      this.loadDefaultStageImage();
    }
    this.fpsFrames = 0;
    this.fpsTimeSum = 0;
    this.showCanvasLayer();
    this.resize();
    this.syncScrollMetrics();

    const onMouseMove = (e: MouseEvent) => {
      this.targetMouseX = (e.clientX / Math.max(this.viewW, 1) - 0.5) * 2;
      this.targetMouseY = (e.clientY / Math.max(this.viewH, 1) - 0.5) * 2;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!e.touches || !e.touches.length) return;
      const t = e.touches[0];
      this.targetMouseX = (t.clientX / Math.max(this.viewW, 1) - 0.5) * 1.6;
      this.targetMouseY = (t.clientY / Math.max(this.viewH, 1) - 0.5) * 1.6;
    };

    const onScroll = () => this.syncScrollMetrics();
    const onResize = () => this.resize();

    const onVisibility = () => {
      if (!document.hidden && !this.prefersReducedMotion && !this.rafId) {
        this.lastTime = performance.now();
        this.fpsFrames = 0;
        this.fpsTimeSum = 0;
        this.warmupUntil = this.lastTime + 1200;
        this.rafId = window.requestAnimationFrame(this.tick);
      }
    };

    const onMotionChange = (e: MediaQueryListEvent) => {
      this.prefersReducedMotion = e.matches;
      if (this.prefersReducedMotion) {
        if (this.rafId) {
          window.cancelAnimationFrame(this.rafId);
          this.rafId = 0;
        }
        this.renderStatic();
      } else if (!document.hidden && !this.rafId) {
        this.lastTime = performance.now();
        this.rafId = window.requestAnimationFrame(this.tick);
      }
    };

    const resizeObs =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => this.syncScrollMetrics())
        : null;
    if (resizeObs) resizeObs.observe(document.body);

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    motionQuery?.addEventListener?.('change', onMotionChange);

    this.cleanupFns.push(
      () => window.removeEventListener('mousemove', onMouseMove),
      () => window.removeEventListener('touchmove', onTouchMove),
      () => window.removeEventListener('scroll', onScroll),
      () => window.removeEventListener('resize', onResize),
      () => document.removeEventListener('visibilitychange', onVisibility),
      () => motionQuery?.removeEventListener?.('change', onMotionChange),
      () => resizeObs?.disconnect()
    );

    this.emitStatus();
    if (this.prefersReducedMotion) {
      this.renderStatic();
    } else {
      this.lastTime = performance.now();
      this.warmupUntil = this.lastTime + 1800;
      this.rafId = window.requestAnimationFrame(this.tick);
    }

    return () => this.destroy();
  }

  private initWebGL(canvas: HTMLCanvasElement): boolean {
    const attrs: WebGLContextAttributes = {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: this.activeQuality === 'eco' ? 'low-power' : 'high-performance'
    };

    let gl: WebGLRenderingContext | null = null;
    let webgl2 = false;
    try {
      const ctx2 = canvas.getContext('webgl2', attrs);
      if (ctx2) {
        gl = ctx2;
        webgl2 = true;
      } else {
        gl = (canvas.getContext('webgl', attrs) ||
          canvas.getContext('experimental-webgl', attrs)) as WebGLRenderingContext | null;
      }
    } catch {
      gl = null;
    }

    if (!gl) return false;

    const stageProg = linkProgram(gl, STAGE_VERT_SRC, STAGE_FRAG_SRC);
    const particleProg = linkProgram(gl, PARTICLE_VERT_SRC, PARTICLE_FRAG_SRC);
    if (!stageProg || !particleProg) {
      if (stageProg) gl.deleteProgram(stageProg);
      if (particleProg) gl.deleteProgram(particleProg);
      return false;
    }

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    const maxParticles = QUALITY_PRESETS.high.particles;
    const particleData = new Float32Array(maxParticles * 6);
    for (let i = 0; i < maxParticles; i++) {
      const off = i * 6;
      const isShard = i % 3 === 0 ? 1.0 : 0.0;
      particleData[off] = (Math.random() - 0.5) * 2.08;
      particleData[off + 1] = Math.random();
      particleData[off + 2] = 0.012 + Math.random() * 0.024;
      particleData[off + 3] = isShard > 0.5 ? 11 + Math.random() * 14 : 9 + Math.random() * 20;
      particleData[off + 4] = isShard;
      particleData[off + 5] = Math.random() * Math.PI * 2;
    }
    const particleBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, particleBuf);
    gl.bufferData(gl.ARRAY_BUFFER, particleData, gl.STATIC_DRAW);

    const emptyTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, emptyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([5, 3, 11, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.gl = gl;
    this.isWebGL2 = webgl2;
    this.stageProg = stageProg;
    this.particleProg = particleProg;
    this.quadBuf = quadBuf;
    this.particleBuf = particleBuf;
    this.emptyTex = emptyTex;
    this.backend = 'webgl';

    this.stageAttrPos = gl.getAttribLocation(stageProg, 'aPos');
    this.partAttrSeed = gl.getAttribLocation(particleProg, 'aSeed');
    this.partAttrMeta = gl.getAttribLocation(particleProg, 'aMeta');

    this.stageLocs = {
      uTexFull: gl.getUniformLocation(stageProg, 'uTexFull'),
      uHasTexture: gl.getUniformLocation(stageProg, 'uHasTexture'),
      uQuality: gl.getUniformLocation(stageProg, 'uQuality'),
      uTexAspect: gl.getUniformLocation(stageProg, 'uTexAspect'),
      uTexelSize: gl.getUniformLocation(stageProg, 'uTexelSize'),
      uResolution: gl.getUniformLocation(stageProg, 'uResolution'),
      uTime: gl.getUniformLocation(stageProg, 'uTime'),
      uMouse: gl.getUniformLocation(stageProg, 'uMouse'),
      uScroll: gl.getUniformLocation(stageProg, 'uScroll'),
      uAspect: gl.getUniformLocation(stageProg, 'uAspect'),
      uAccentColor: gl.getUniformLocation(stageProg, 'uAccentColor'),
      uSecondaryColor: gl.getUniformLocation(stageProg, 'uSecondaryColor')
    };

    this.partLocs = {
      uTime: gl.getUniformLocation(particleProg, 'uTime'),
      uScroll: gl.getUniformLocation(particleProg, 'uScroll'),
      uMouse: gl.getUniformLocation(particleProg, 'uMouse'),
      uDpr: gl.getUniformLocation(particleProg, 'uDpr'),
      uAspect: gl.getUniformLocation(particleProg, 'uAspect'),
      uAccentColor: gl.getUniformLocation(particleProg, 'uAccentColor'),
      uSecondaryColor: gl.getUniformLocation(particleProg, 'uSecondaryColor')
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      this.gl = null;
      if (this.fallbackCanvas) {
        this.initFallback(this.fallbackCanvas);
        this.showCanvasLayer();
        this.resize();
        this.emitStatus();
      }
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    this.cleanupFns.push(() => canvas.removeEventListener('webglcontextlost', onContextLost));

    return true;
  }

  private initFallback(canvas: HTMLCanvasElement): void {
    this.backend = 'canvas2d';
    this.fallbackCtx = canvas.getContext('2d');
  }

  private uploadWebGLTexture(img: HTMLImageElement): void {
    const gl = this.gl;
    if (!gl) return;
    if (this.customTex) {
      gl.deleteTexture(this.customTex);
      this.customTex = null;
    }
    const tex = gl.createTexture();
    if (!tex) return;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    const canMipmap = this.isWebGL2 || (isPow2(img.naturalWidth) && isPow2(img.naturalHeight));
    if (canMipmap) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);

    this.customTex = tex;
    this.texW = Math.max(img.naturalWidth, 1);
    this.texH = Math.max(img.naturalHeight, 1);
  }

  private resize(): void {
    if (typeof window === 'undefined') return;
    const preset = QUALITY_PRESETS[this.activeQuality];
    this.dpr = Math.min(window.devicePixelRatio || 1, preset.maxDpr);
    this.viewW = Math.max(window.innerWidth, 1);
    this.viewH = Math.max(window.innerHeight, 1);
    const targetW = Math.round(this.viewW * this.dpr);
    const targetH = Math.round(this.viewH * this.dpr);

    if (this.backend === 'webgl' && this.webglCanvas && this.gl) {
      if (this.webglCanvas.width !== targetW || this.webglCanvas.height !== targetH) {
        this.webglCanvas.width = targetW;
        this.webglCanvas.height = targetH;
      }
      this.gl.viewport(0, 0, targetW, targetH);
    } else if (this.fallbackCanvas && this.fallbackCtx) {
      if (this.fallbackCanvas.width !== targetW || this.fallbackCanvas.height !== targetH) {
        this.fallbackCanvas.width = targetW;
        this.fallbackCanvas.height = targetH;
      }
      this.fallbackCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
  }

  private updateHudDom(): void {
    const { frameCounter, scrubberFill, scrubberTrack, scrollBtn, scrollBtnText } = this.hudRefs;
    const pctNum = Math.round(this.currentProgress * 100);
    if (frameCounter) {
      frameCounter.textContent = `${this.activeQuality.toUpperCase()} · ${pctNum}%`;
    }
    const pct = (this.currentProgress * 100).toFixed(1);
    if (scrubberFill) {
      scrubberFill.style.width = `${pct}%`;
    }
    if (scrubberTrack) {
      scrubberTrack.setAttribute('aria-valuenow', String(pctNum));
    }
    const atBottom = this.currentProgress > 0.88;
    if (scrollBtn) {
      scrollBtn.classList.toggle('at-bottom', atBottom);
    }
    if (scrollBtnText) {
      scrollBtnText.textContent = atBottom ? 'Top' : 'Bottom';
    }
  }

  private renderStatic(): void {
    this.updateHudDom();
    this.drawFrame(0, 0);
  }

  private drawFrame(tSec: number, dtScale: number): void {
    if (this.backend === 'webgl' && this.gl && this.stageProg && this.particleProg) {
      this.drawWebGL(tSec);
    } else if (this.fallbackCtx) {
      this.drawCanvas2D(dtScale);
    }
  }

  private drawWebGL(tSec: number): void {
    const gl = this.gl;
    if (!gl || !this.stageProg || !this.particleProg) return;
    const preset = QUALITY_PRESETS[this.activeQuality];
    const aspect = this.viewW / Math.max(this.viewH, 1);

    gl.disable(gl.BLEND);
    gl.useProgram(this.stageProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(this.stageAttrPos);
    gl.vertexAttribPointer(this.stageAttrPos, 2, gl.FLOAT, false, 0, 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.customTex ?? this.emptyTex);
    gl.uniform1i(this.stageLocs.uTexFull, 0);
    gl.uniform1f(this.stageLocs.uHasTexture, this.customTex ? 1.0 : 0.0);
    gl.uniform1f(this.stageLocs.uQuality, preset.uQuality);
    gl.uniform1f(this.stageLocs.uTexAspect, this.texW / Math.max(this.texH, 1));
    gl.uniform2f(this.stageLocs.uTexelSize, 1 / this.texW, 1 / this.texH);
    gl.uniform2f(this.stageLocs.uResolution, this.viewW * this.dpr, this.viewH * this.dpr);
    gl.uniform1f(this.stageLocs.uTime, tSec);
    gl.uniform2f(this.stageLocs.uMouse, this.mouseX, this.mouseY);
    gl.uniform1f(this.stageLocs.uScroll, this.currentProgress);
    gl.uniform1f(this.stageLocs.uAspect, aspect);
    gl.uniform3f(this.stageLocs.uAccentColor, this.theme.vec3[0], this.theme.vec3[1], this.theme.vec3[2]);
    gl.uniform3f(this.stageLocs.uSecondaryColor, this.theme.secVec3[0], this.theme.secVec3[1], this.theme.secVec3[2]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (preset.particles > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.useProgram(this.particleProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuf);
      const stride = 24;
      gl.enableVertexAttribArray(this.partAttrSeed);
      gl.vertexAttribPointer(this.partAttrSeed, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(this.partAttrMeta);
      gl.vertexAttribPointer(this.partAttrMeta, 4, gl.FLOAT, false, stride, 8);

      gl.uniform1f(this.partLocs.uTime, tSec);
      gl.uniform1f(this.partLocs.uScroll, this.currentProgress);
      gl.uniform2f(this.partLocs.uMouse, this.mouseX, this.mouseY);
      gl.uniform1f(this.partLocs.uDpr, this.dpr);
      gl.uniform1f(this.partLocs.uAspect, aspect);
      gl.uniform3f(this.partLocs.uAccentColor, this.theme.vec3[0], this.theme.vec3[1], this.theme.vec3[2]);
      gl.uniform3f(this.partLocs.uSecondaryColor, this.theme.secVec3[0], this.theme.secVec3[1], this.theme.secVec3[2]);
      gl.drawArrays(gl.POINTS, 0, preset.particles);
    }
  }

  private drawCanvas2D(dtScale: number): void {
    const ctx = this.fallbackCtx;
    if (!ctx) return;
    const w = this.viewW;
    const h = this.viewH;
    const preset = QUALITY_PRESETS[this.activeQuality];

    ctx.fillStyle = '#05030b';
    ctx.fillRect(0, 0, w, h);

    if (this.activeImage && this.activeImage.complete && this.activeImage.naturalWidth) {
      const img = this.activeImage;
      const aspect = img.naturalWidth / img.naturalHeight;
      let dw = w * 1.08;
      let dh = dw / aspect;
      if (dh < h * 1.08) {
        dh = h * 1.08;
        dw = dh * aspect;
      }
      const dx = (w - dw) * 0.5 - this.mouseX * 18;
      const dy = (h - dh) * 0.5 - this.mouseY * 12;
      ctx.globalAlpha = Math.max(0.45, 1 - this.currentProgress * 0.45);
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.globalAlpha = 1;
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#070618');
      grad.addColorStop(1, '#04030b');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    for (let i = 0; i < preset.fallbackParticles; i++) {
      const p = this.fallbackParticles[i];
      if (dtScale > 0) {
        p.x += p.vx * dtScale;
        p.y += p.vy * dtScale;
        if (p.y < -0.05) {
          p.y = 1.05;
          p.x = Math.random();
        }
        if (p.x < -0.05) p.x = 1.05;
        if (p.x > 1.05) p.x = -0.05;
      }
      ctx.fillStyle = `rgba(${this.theme.rgbTuple}, ${p.a})`;
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private stepWatchdog(rawDt: number, now: number): void {
    if (this.qualityPref !== 'auto' || now < this.warmupUntil || this.activeQuality === 'eco') {
      return;
    }
    this.fpsFrames++;
    this.fpsTimeSum += rawDt;
    if (this.fpsFrames >= 45) {
      const avgMs = (this.fpsTimeSum / this.fpsFrames) * 1000;
      this.fpsFrames = 0;
      this.fpsTimeSum = 0;
      if (avgMs > 32) {
        const nextTier: QualityTier = this.activeQuality === 'high' ? 'balanced' : 'eco';
        this.warmupUntil = now + 1800;
        this.applyActiveQuality(nextTier);
      }
    }
  }

  private tick = (now: number): void => {
    if (!this.mounted || document.hidden || this.prefersReducedMotion) {
      this.rafId = 0;
      return;
    }

    const rawDt = Math.min((now - this.lastTime) * 0.001, 0.1);
    this.stepWatchdog(rawDt, now);

    if (this.activeQuality === 'eco' && now - this.lastEcoDraw < 30) {
      this.rafId = window.requestAnimationFrame(this.tick);
      return;
    }
    this.lastEcoDraw = now;

    const dt = Math.min(rawDt, 0.05);
    this.lastTime = now;
    const smooth = 1 - Math.exp(-6.0 * dt);
    this.mouseX += (this.targetMouseX - this.mouseX) * smooth;
    this.mouseY += (this.targetMouseY - this.mouseY) * smooth;
    this.currentProgress += (this.targetProgress - this.currentProgress) * smooth;

    const tSec = now * 0.001;
    this.updateHudDom();
    this.drawFrame(tSec, dt * 60);

    this.rafId = window.requestAnimationFrame(this.tick);
  };

  public destroy(): void {
    this.mounted = false;
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.cleanupFns.forEach((fn) => fn());
    this.cleanupFns = [];

    if (this.gl) {
      if (this.customTex) this.gl.deleteTexture(this.customTex);
      if (this.emptyTex) this.gl.deleteTexture(this.emptyTex);
      if (this.quadBuf) this.gl.deleteBuffer(this.quadBuf);
      if (this.particleBuf) this.gl.deleteBuffer(this.particleBuf);
      if (this.stageProg) this.gl.deleteProgram(this.stageProg);
      if (this.particleProg) this.gl.deleteProgram(this.particleProg);
      this.gl = null;
    }
    this.customTex = null;
    this.emptyTex = null;
    this.quadBuf = null;
    this.particleBuf = null;
    this.stageProg = null;
    this.particleProg = null;
  }
}
