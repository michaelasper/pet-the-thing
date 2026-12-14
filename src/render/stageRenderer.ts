import { roomUVToStage } from '../core/math';
import type {
  PokemonSpec,
  ProportionsState,
  StageView,
  ThemeMode,
  Vec2,
} from '../core/types';
import type { BodyMesh } from '../physics/bodyMesh';
import type { ElectricField } from '../physics/electric';
import type { TailPhysics } from '../physics/tailPhysics';
import type { ActiveHandImages, SpeciesAssetBundle } from '../pokemon/assets';
import type { ComfortParticles } from '../pokemon/particles';
import { drawElectricEffects } from './electricRenderer';
import { HandRenderer, type HandPoseState } from './handRenderer';
import { createMeshRenderer, type MeshRenderTarget } from './meshRenderer';
import { drawMoonlight } from './moonlight';
import {
  drawBulbasaurRump,
  drawCharmanderFlame,
  drawRearTail,
} from './tailRenderer';

export interface StageFrameState {
  spec: PokemonSpec;
  proportions: ProportionsState;
  theme: ThemeMode;
  time: number;
  comfort: number;
  mesh: BodyMesh;
  tail: TailPhysics;
  electric: ElectricField;
  particles: ComfortParticles;
  handPose: HandPoseState;
  reducedMotion: boolean;
  sceneImage: HTMLImageElement;
  handImages: ActiveHandImages;
  speciesAssets: SpeciesAssetBundle;
}

export class StageRenderer {
  private readonly meshRenderer: MeshRenderTarget;
  private readonly handRenderer = new HandRenderer();
  private readonly shadowQuarter: HTMLCanvasElement;
  private readonly shadowQuarterCtx: CanvasRenderingContext2D;
  private readonly shadowEighth: HTMLCanvasElement;
  private readonly shadowEighthCtx: CanvasRenderingContext2D;

  constructor() {
    this.meshRenderer = createMeshRenderer();

    this.shadowQuarter = document.createElement('canvas');
    this.shadowQuarter.width = 256;
    this.shadowQuarter.height = 160;
    const qCtx = this.shadowQuarter.getContext('2d');
    if (!qCtx) throw new Error('Shadow quarter buffer unavailable');
    this.shadowQuarterCtx = qCtx;

    this.shadowEighth = document.createElement('canvas');
    this.shadowEighth.width = 128;
    this.shadowEighth.height = 80;
    const eCtx = this.shadowEighth.getContext('2d');
    if (!eCtx) throw new Error('Shadow eighth buffer unavailable');
    this.shadowEighthCtx = eCtx;
  }

  get rendererKind(): 'webgl' | '2d' {
    return this.meshRenderer.kind;
  }

  /**
   * Layer 2: Multi-pass downsampled (1/4 + 1/8) companion cast shadow tinted
   * #382316 with 4-tap bilinear offset draws (zero ctx.filter).
   */
  private drawCompanionShadow(
    ctx: CanvasRenderingContext2D,
    view: StageView,
    bodyCanvas: HTMLCanvasElement,
    spec: PokemonSpec,
    tail: TailPhysics,
    tailImage: HTMLImageElement | null,
    time: number
  ): void {
    const qw = Math.max(32, Math.round(view.width * 0.25));
    const qh = Math.max(20, Math.round(view.height * 0.25));
    if (this.shadowQuarter.width !== qw || this.shadowQuarter.height !== qh) {
      this.shadowQuarter.width = qw;
      this.shadowQuarter.height = qh;
      this.shadowEighth.width = Math.max(16, Math.round(qw * 0.5));
      this.shadowEighth.height = Math.max(10, Math.round(qh * 0.5));
    }

    const qCtx = this.shadowQuarterCtx;
    qCtx.clearRect(0, 0, qw, qh);
    qCtx.save();
    qCtx.scale(0.25, 0.25);

    // Draw rear tail silhouette + deformed body silhouette into 1/4 shadow buffer
    if (tail.hasRearTail && tailImage) {
      drawRearTail(qCtx, view, spec, tail, tailImage, time);
    }
    qCtx.drawImage(bodyCanvas, view.roomX, view.roomY, view.roomW, view.roomH);
    qCtx.globalCompositeOperation = 'source-in';
    qCtx.fillStyle = '#382316';
    qCtx.fillRect(0, 0, view.width, view.height);
    qCtx.restore();

    // Downsample to 1/8 for wide soft ambient shadow penumbra
    const ew = this.shadowEighth.width;
    const eh = this.shadowEighth.height;
    const eCtx = this.shadowEighthCtx;
    eCtx.clearRect(0, 0, ew, eh);
    eCtx.imageSmoothingEnabled = true;
    eCtx.imageSmoothingQuality = 'high';
    eCtx.drawImage(this.shadowQuarter, 0, 0, ew, eh);

    const ox = 8 * view.scale;
    const oy = 11 * view.scale;
    const spreadTight = 4 * view.scale;
    const spreadWide = 11 * view.scale;

    ctx.save();
    // Tight contact occlusion (1/4 pass)
    ctx.globalAlpha = 0.075;
    ctx.drawImage(this.shadowQuarter, ox - spreadTight, oy - spreadTight * 0.6, view.width, view.height);
    ctx.drawImage(this.shadowQuarter, ox + spreadTight, oy - spreadTight * 0.6, view.width, view.height);
    ctx.drawImage(this.shadowQuarter, ox - spreadTight, oy + spreadTight, view.width, view.height);
    ctx.drawImage(this.shadowQuarter, ox + spreadTight, oy + spreadTight, view.width, view.height);

    // Wide soft penumbra (1/8 pass)
    ctx.globalAlpha = 0.055;
    ctx.drawImage(this.shadowEighth, ox - spreadWide, oy - spreadWide * 0.6, view.width, view.height);
    ctx.drawImage(this.shadowEighth, ox + spreadWide, oy - spreadWide * 0.6, view.width, view.height);
    ctx.drawImage(this.shadowEighth, ox - spreadWide, oy + spreadWide, view.width, view.height);
    ctx.drawImage(this.shadowEighth, ox + spreadWide, oy + spreadWide, view.width, view.height);
    ctx.restore();
  }

  /**
   * Layer 5: Subtle over-body articulated overlays for Bulbasaur (leaf rustle
   * highlights) and Jigglypuff (plush forehead curl bounce sheen).
   */
  private drawOverBodyOverlays(
    ctx: CanvasRenderingContext2D,
    view: StageView,
    frame: StageFrameState
  ): void {
    const { spec, mesh, proportions, time, reducedMotion } = frame;

    if (spec.secondary.topology === 'dorsal-bulb' && mesh.bulbRustle > 0.02) {
      const center = mesh.sampleMesh(spec.secondary.bulbAnchorUV);
      const pos = roomUVToStage(center, view);
      const r = spec.secondary.bulbRadius * view.roomW * proportions.sizeScale * 0.85;
      const sway = Math.sin(time * 16) * mesh.bulbRustle * (reducedMotion ? 0.03 : 0.09);

      ctx.save();
      ctx.translate(pos.sx, pos.sy);
      ctx.rotate(sway);
      ctx.globalAlpha = mesh.bulbRustle * 0.24;
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + sway * 1.4;
        ctx.strokeStyle = spec.secondary.petalColors[i % 3] ?? '#8bb54f';
        ctx.lineWidth = Math.max(1.5, 2.8 * view.scale);
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.72, a, a + 0.55);
        ctx.stroke();
      }
      ctx.restore();
    } else if (
      spec.secondary.topology === 'cranial-curl' &&
      Math.abs(mesh.curlBounce) > 0.0006
    ) {
      const center = mesh.sampleMesh(spec.secondary.curlAnchorUV);
      const pos = roomUVToStage(center, view);
      const r = spec.secondary.curlRadius * view.roomW * proportions.sizeScale * 0.65;
      ctx.save();
      ctx.globalAlpha = Math.min(0.22, Math.abs(mesh.curlBounce) * 10);
      const grad = ctx.createRadialGradient(
        pos.sx - r * 0.25,
        pos.sy - r * 0.25,
        0,
        pos.sx,
        pos.sy,
        r
      );
      grad.addColorStop(0, '#fff4f8');
      grad.addColorStop(1, 'rgba(255, 224, 236, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(pos.sx, pos.sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  render(
    ctx: CanvasRenderingContext2D,
    view: StageView,
    frame: StageFrameState
  ): void {
    const {
      spec,
      proportions,
      theme,
      time,
      comfort,
      mesh,
      tail,
      electric,
      particles,
      handPose,
      reducedMotion,
      sceneImage,
      handImages,
      speciesAssets,
    } = frame;

    const isDark = theme === 'dark';

    // Pre-render deformable body mesh (used for both Layer 2 cast shadow & Layer 4 body)
    const bodyCanvas = this.meshRenderer.renderBody(
      speciesAssets.id,
      speciesAssets.body,
      mesh,
      speciesAssets.quadMask,
      view,
      handPose.visible ? handPose.pad : null,
      handPose.visible ? handPose.pressure : 0
    );

    ctx.save();
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);

    // Layer 1: Background scene (cushion, couch, or sunlit meadow grass)
    ctx.drawImage(
      sceneImage,
      view.roomX,
      view.roomY,
      view.roomW,
      view.roomH
    );

    // Layer 2: Soft multi-pass downsampled companion cast shadow (zero ctx.filter)
    this.drawCompanionShadow(
      ctx,
      view,
      bodyCanvas,
      spec,
      tail,
      speciesAssets.tail,
      time
    );

    // Layer 3: Under-body rear tail OR Bulbasaur under-body wiggle rump
    if (spec.secondary.topology === 'rear-tail') {
      drawRearTail(ctx, view, spec, tail, speciesAssets.tail, time);
    } else if (spec.secondary.topology === 'dorsal-bulb') {
      const rumpPos = mesh.sampleMesh(spec.secondary.rumpSocketUV);
      drawBulbasaurRump(
        ctx,
        view,
        rumpPos,
        proportions.sizeScale,
        comfort,
        time,
        reducedMotion
      );
    }

    // Layer 4: Deformable body mesh (WebGL1 primary / Canvas 2D fallback)
    ctx.drawImage(bodyCanvas, view.roomX, view.roomY, view.roomW, view.roomH);

    // Layer 5: Subtle over-body articulated overlays (Bulbasaur petal rustle / Jigglypuff curl bounce)
    this.drawOverBodyOverlays(ctx, view, frame);

    // Layer 6: Downsampled altitude-responsive hand cast shadow (zero ctx.filter)
    this.handRenderer.drawShadow(
      ctx,
      view,
      handPose,
      handImages.open,
      handImages.grip
    );

    // Layer 7: Semi-realistic overhead hand with dynamic sleeveDrop
    this.handRenderer.drawHand(
      ctx,
      view,
      handPose,
      handImages.open,
      handImages.grip
    );

    // Layer 8: Subtle coat-contact fingertip fur fringe
    this.handRenderer.drawFingertipFurFringe(ctx, view, handPose, spec);

    // Layer 9: Moonlight atmosphere pass (dark mode)
    if (isDark) {
      drawMoonlight(ctx, view);
    }

    // Layer 10: Post-moonlight emissive highlights, Pikachu electric arcs & comfort particles
    let cheekPositions: [Vec2, Vec2] | null = null;
    if (spec.electric) {
      cheekPositions = [
        mesh.sampleMesh(spec.electric.cheekAnchorsUV[0]),
        mesh.sampleMesh(spec.electric.cheekAnchorsUV[1]),
      ];
    }
    drawElectricEffects(
      ctx,
      view,
      spec,
      electric,
      tail.nodes,
      cheekPositions,
      isDark,
      reducedMotion
    );
    drawCharmanderFlame(
      ctx,
      view,
      spec,
      tail,
      comfort,
      time,
      isDark,
      reducedMotion
    );
    particles.draw(ctx, view, spec, isDark);

    ctx.restore();
  }

  dispose(): void {
    this.meshRenderer.dispose();
  }
}
