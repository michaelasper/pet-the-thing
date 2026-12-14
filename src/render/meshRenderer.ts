import { MESH_COLS, MESH_ROWS, MESH_VERTEX_COUNT, type BodyMesh } from '../physics/bodyMesh';
import type { StageView, Vec2 } from '../core/types';

export interface MeshRenderTarget {
  readonly kind: 'webgl' | '2d';
  renderBody(
    speciesKey: string,
    bodyImage: HTMLImageElement,
    mesh: BodyMesh,
    quadMask: Uint8Array,
    view: StageView,
    pad: Vec2 | null,
    pressure: number
  ): HTMLCanvasElement;
  dispose(): void;
}

const VERTEX_SHADER = `
attribute vec2 a_pos;
attribute vec2 a_uv;
attribute float a_shade;
varying vec2 v_uv;
varying float v_shade;
void main() {
  gl_Position = vec4(a_pos.x * 2.0 - 1.0, 1.0 - a_pos.y * 2.0, 0.0, 1.0);
  v_uv = a_uv;
  v_shade = a_shade;
}
`;

const FRAGMENT_SHADER = `
precision mediump float;
uniform sampler2D u_tex;
varying vec2 v_uv;
varying float v_shade;
void main() {
  vec4 tex = texture2D(u_tex, v_uv);
  if (tex.a < 0.04) discard;
  float cleanA = smoothstep(0.04, 0.20, tex.a) * tex.a / max(tex.a, 0.0001);
  float finalA = min(tex.a, cleanA);
  vec3 baseRgb = tex.rgb * (finalA / max(tex.a, 0.0001));
  vec3 lit = clamp(baseRgb + vec3(v_shade) * finalA, vec3(0.0), vec3(finalA));
  gl_FragColor = vec4(lit, finalA);
}
`;

function drawAffineTriangle(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number,
  padPx: number
): void {
  const denom = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0);
  if (Math.abs(denom) < 1e-4) return;

  let c0x = dx0;
  let c0y = dy0;
  let c1x = dx1;
  let c1y = dy1;
  let c2x = dx2;
  let c2y = dy2;

  if (padPx > 0) {
    const cx = (dx0 + dx1 + dx2) / 3;
    const cy = (dy0 + dy1 + dy2) / 3;
    const expand = (x: number, y: number): [number, number] => {
      const vx = x - cx;
      const vy = y - cy;
      const len = Math.hypot(vx, vy) + 1e-5;
      return [x + (vx / len) * padPx, y + (vy / len) * padPx];
    };
    [c0x, c0y] = expand(dx0, dy0);
    [c1x, c1y] = expand(dx1, dy1);
    [c2x, c2y] = expand(dx2, dy2);
  }

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(c0x, c0y);
  ctx.lineTo(c1x, c1y);
  ctx.lineTo(c2x, c2y);
  ctx.closePath();
  ctx.clip();

  const a = ((dx1 - dx0) * (sy2 - sy0) - (dx2 - dx0) * (sy1 - sy0)) / denom;
  const b = ((dy1 - dy0) * (sy2 - sy0) - (dy2 - dy0) * (sy1 - sy0)) / denom;
  const c = ((dx2 - dx0) * (sx1 - sx0) - (dx1 - dx0) * (sx2 - sx0)) / denom;
  const d = ((dy2 - dy0) * (sx1 - sx0) - (dy1 - dy0) * (sx2 - sx0)) / denom;
  const e = dx0 - a * sx0 - c * sy0;
  const f = dy0 - b * sx0 - d * sy0;

  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

export function computeMaxMeshDeltaPx(
  posU: Float32Array,
  posV: Float32Array,
  prevPosU: Float32Array,
  prevPosV: Float32Array,
  targetW: number,
  targetH: number
): number {
  let maxDelta = 0;
  const len = Math.min(posU.length, posV.length, prevPosU.length, prevPosV.length);
  for (let i = 0; i < len; i++) {
    const du = Math.abs((posU[i] ?? 0) - (prevPosU[i] ?? 0)) * targetW;
    const dv = Math.abs((posV[i] ?? 0) - (prevPosV[i] ?? 0)) * targetH;
    if (du > maxDelta) maxDelta = du;
    if (dv > maxDelta) maxDelta = dv;
  }
  return maxDelta;
}

export class Canvas2DMeshRenderer implements MeshRenderTarget {
  readonly kind = '2d' as const;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly lastRenderedPosU = new Float32Array(MESH_VERTEX_COUNT);
  private readonly lastRenderedPosV = new Float32Array(MESH_VERTEX_COUNT);
  private hasRendered = false;
  private lastSpecies = '';
  private lastBodyImage: HTMLImageElement | null = null;
  private lastW = 0;
  private lastH = 0;
  private lastPadKey = '';

  constructor() {
    this.canvas = document.createElement('canvas');
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to initialize Canvas2DMeshRenderer');
    this.ctx = ctx;
  }

  renderBody(
    speciesKey: string,
    bodyImage: HTMLImageElement,
    mesh: BodyMesh,
    quadMask: Uint8Array,
    view: StageView,
    pad: Vec2 | null,
    pressure: number
  ): HTMLCanvasElement {
    const targetW = Math.max(1, Math.round(view.roomW * view.dpr));
    const targetH = Math.max(1, Math.round(view.roomH * view.dpr));
    const resized = targetW !== this.lastW || targetH !== this.lastH;
    const textureChanged =
      speciesKey !== this.lastSpecies || bodyImage !== this.lastBodyImage;
    if (resized || textureChanged) {
      this.hasRendered = false;
    }

    const padKey =
      pad && pressure > 0.05
        ? `${Math.round(pad.u * 200)}:${Math.round(pad.v * 200)}:${Math.round(pressure * 20)}`
        : '';
    const maxDeltaPx = this.hasRendered
      ? computeMaxMeshDeltaPx(
          mesh.posU,
          mesh.posV,
          this.lastRenderedPosU,
          this.lastRenderedPosV,
          targetW,
          targetH
        )
      : Infinity;

    if (this.hasRendered && padKey === this.lastPadKey && maxDeltaPx < 0.15) {
      return this.canvas;
    }

    if (resized) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.lastW = targetW;
      this.lastH = targetH;
    }
    this.lastSpecies = speciesKey;
    this.lastBodyImage = bodyImage;
    this.lastPadKey = padKey;
    this.lastRenderedPosU.set(mesh.posU);
    this.lastRenderedPosV.set(mesh.posV);
    this.hasRendered = true;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const imgW = bodyImage.naturalWidth || bodyImage.width;
    const imgH = bodyImage.naturalHeight || bodyImage.height;
    const qCols = MESH_COLS - 1;
    const qRows = MESH_ROWS - 1;

    for (let qr = 0; qr < qRows; qr++) {
      for (let qc = 0; qc < qCols; qc++) {
        const qFlag = quadMask[qr * qCols + qc] ?? 1;
        if (qFlag === 0) continue; // Pre-culled transparent quad
        const padPx = qFlag === 2 ? 0.5 : 0; // Pad ONLY opaque interior triangles

        const tl = qr * MESH_COLS + qc;
        const tr = tl + 1;
        const bl = tl + MESH_COLS;
        const br = bl + 1;

        const su0 = (mesh.restU[tl] ?? 0) * imgW;
        const sv0 = (mesh.restV[tl] ?? 0) * imgH;
        const su1 = (mesh.restU[tr] ?? 0) * imgW;
        const sv1 = (mesh.restV[tr] ?? 0) * imgH;
        const su2 = (mesh.restU[bl] ?? 0) * imgW;
        const sv2 = (mesh.restV[bl] ?? 0) * imgH;
        const su3 = (mesh.restU[br] ?? 0) * imgW;
        const sv3 = (mesh.restV[br] ?? 0) * imgH;

        const dx0 = (mesh.posU[tl] ?? 0) * targetW;
        const dy0 = (mesh.posV[tl] ?? 0) * targetH;
        const dx1 = (mesh.posU[tr] ?? 0) * targetW;
        const dy1 = (mesh.posV[tr] ?? 0) * targetH;
        const dx2 = (mesh.posU[bl] ?? 0) * targetW;
        const dy2 = (mesh.posV[bl] ?? 0) * targetH;
        const dx3 = (mesh.posU[br] ?? 0) * targetW;
        const dy3 = (mesh.posV[br] ?? 0) * targetH;

        drawAffineTriangle(ctx, bodyImage, su0, sv0, su1, sv1, su2, sv2, dx0, dy0, dx1, dy1, dx2, dy2, padPx);
        drawAffineTriangle(ctx, bodyImage, su1, sv1, su3, sv3, su2, sv2, dx1, dy1, dx3, dy3, dx2, dy2, padPx);
      }
    }

    // Subtle radial dimple shade on Canvas 2D fallback
    if (pad && pressure > 0.05) {
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      const cx = pad.u * targetW;
      const cy = pad.v * targetH;
      const rad = 0.085 * targetW;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grad.addColorStop(0, `rgba(45, 25, 10, ${(0.12 * pressure).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(45, 25, 10, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
      ctx.restore();
    }

    return this.canvas;
  }

  dispose(): void {
    this.hasRendered = false;
    this.lastBodyImage = null;
    this.canvas.width = 1;
    this.canvas.height = 1;
  }
}

export class WebGLMeshRenderer implements MeshRenderTarget {
  readonly kind = 'webgl' as const;
  private readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private posBuf: WebGLBuffer | null = null;
  private uvBuf: WebGLBuffer | null = null;
  private shadeBuf: WebGLBuffer | null = null;
  private indexBuf: WebGLBuffer | null = null;
  private aPos = -1;
  private aUv = -1;
  private aShade = -1;
  private uTex: WebGLUniformLocation | null = null;
  private readonly textures = new Map<HTMLImageElement, WebGLTexture>();
  private readonly interleavedPos = new Float32Array(MESH_VERTEX_COUNT * 2);
  private readonly interleavedUv = new Float32Array(MESH_VERTEX_COUNT * 2);
  private uvUploaded = false;
  private contextLost = false;
  private fallback: Canvas2DMeshRenderer | null = null;

  private readonly onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.textures.clear();
  };

  private readonly onContextRestored = () => {
    this.contextLost = !this.initGL();
  };

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);

    const gl = this.canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error('WebGL1 unavailable');
    }
    this.gl = gl;
    if (!this.initGL()) {
      throw new Error('WebGL1 shader initialization failed');
    }
  }

  private compileShader(type: number, source: string): WebGLShader | null {
    const gl = this.gl;
    if (!gl) return null;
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

  private initGL(): boolean {
    this.program = null;
    const gl = this.gl;
    if (!gl) return false;

    const vs = this.compileShader(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) return false;

    const prog = gl.createProgram();
    if (!prog) return false;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return false;
    }

    this.program = prog;
    this.aPos = gl.getAttribLocation(prog, 'a_pos');
    this.aUv = gl.getAttribLocation(prog, 'a_uv');
    this.aShade = gl.getAttribLocation(prog, 'a_shade');
    this.uTex = gl.getUniformLocation(prog, 'u_tex');

    this.posBuf = gl.createBuffer();
    this.uvBuf = gl.createBuffer();
    this.shadeBuf = gl.createBuffer();
    this.indexBuf = gl.createBuffer();
    this.uvUploaded = false;
    this.textures.clear();

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    return true;
  }

  private getOrUploadTexture(img: HTMLImageElement): WebGLTexture | null {
    const gl = this.gl;
    if (!gl) return null;
    const existing = this.textures.get(img);
    if (existing) return existing;

    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    this.textures.set(img, tex);
    return tex;
  }

  renderBody(
    speciesKey: string,
    bodyImage: HTMLImageElement,
    mesh: BodyMesh,
    quadMask: Uint8Array,
    view: StageView,
    pad: Vec2 | null,
    pressure: number
  ): HTMLCanvasElement {
    const gl = this.gl;
    if (this.contextLost || !gl || !this.program || gl.isContextLost()) {
      this.fallback ??= new Canvas2DMeshRenderer();
      return this.fallback.renderBody(speciesKey, bodyImage, mesh, quadMask, view, pad, pressure);
    }

    const targetW = Math.max(1, Math.round(view.roomW * view.dpr));
    const targetH = Math.max(1, Math.round(view.roomH * view.dpr));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    gl.viewport(0, 0, targetW, targetH);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);

    if (!this.uvUploaded) {
      for (let i = 0; i < MESH_VERTEX_COUNT; i++) {
        this.interleavedUv[i * 2] = mesh.restU[i] ?? 0;
        this.interleavedUv[i * 2 + 1] = mesh.restV[i] ?? 0;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.interleavedUv, gl.STATIC_DRAW);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
      this.uvUploaded = true;
    }

    for (let i = 0; i < MESH_VERTEX_COUNT; i++) {
      this.interleavedPos[i * 2] = mesh.posU[i] ?? 0;
      this.interleavedPos[i * 2 + 1] = mesh.posV[i] ?? 0;
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.interleavedPos, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(this.aPos);
    gl.vertexAttribPointer(this.aPos, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.uvBuf);
    gl.enableVertexAttribArray(this.aUv);
    gl.vertexAttribPointer(this.aUv, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.shadeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.shade, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(this.aShade);
    gl.vertexAttribPointer(this.aShade, 1, gl.FLOAT, false, 0, 0);

    const tex = this.getOrUploadTexture(bodyImage);
    if (!tex) return this.canvas;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.uTex, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuf);
    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);

    return this.canvas;
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.textures.clear();
    this.fallback?.dispose();
  }
}

export function createMeshRenderer(): MeshRenderTarget {
  try {
    return new WebGLMeshRenderer();
  } catch {
    return new Canvas2DMeshRenderer();
  }
}
