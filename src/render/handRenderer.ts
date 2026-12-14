import { clamp, lerp, roomUVToStage } from '../core/math';
import type { PokemonSpec, StageView, Vec2 } from '../core/types';
import type { HandDrawable } from '../pokemon/assets';

export interface HandPoseState {
  visible: boolean;
  pad: Vec2;
  altitude: number; // 0 = resting/contact, 1 = lifted away
  pressure: number;
  gripBlend: number; // 0 = open hand, 1 = cupped tail grip
  yaw: number; // Radians
  opacity: number;
}

export const HAND_SRC_W = 512;
export const HAND_SRC_H = 680;
// Split below the ribbed cuff on both classic gray and dainty ivory sleeves so
// dynamic sleeveDrop extends only the smooth lower knit past the stage bottom.
const SLEEVE_SPLIT_FRAC = 0.925;
const CONTACT_Y_FRAC = 0.23; // Pad center just below fingertips

export interface HandTransform {
  x: number;
  y: number;
  pxPerSrc: number;
  squashY: number;
  pivotX: number;
  pivotY: number;
  extraSleeveSrcPx: number;
}

export function computeHandTransform(
  pose: HandPoseState,
  view: StageView
): HandTransform {
  const stagePt = roomUVToStage(pose.pad, view);
  const liftPx = pose.altitude * 42 * view.scale;
  const scaleBoost = 1 + pose.altitude * 0.095 - pose.pressure * 0.025;
  const handWidthPx = view.roomW * 0.255 * scaleBoost;
  const pxPerSrc = handWidthPx / HAND_SRC_W;
  const pivotX = HAND_SRC_W * 0.495;
  const pivotY = HAND_SRC_H * CONTACT_Y_FRAC;

  // Guarantee rotated & foreshortened sleeve cuff always extends past view.height + 36px
  const squashY = 1 - pose.pressure * 0.032;
  const cosYaw = Math.max(0.5, Math.cos(pose.yaw));
  const cornerLiftPx = HAND_SRC_W * 0.5 * pxPerSrc * Math.abs(Math.sin(pose.yaw));
  const requiredLocalBottomPx =
    (view.height + 36 - (stagePt.sy - liftPx) + cornerLiftPx) / (squashY * cosYaw);
  const extraSleeveSrcPx = Math.max(
    0,
    requiredLocalBottomPx / Math.max(0.1, pxPerSrc) - (HAND_SRC_H - pivotY)
  );

  return {
    x: stagePt.sx,
    y: stagePt.sy - liftPx,
    pxPerSrc,
    squashY,
    pivotX,
    pivotY,
    extraSleeveSrcPx,
  };
}

export class HandRenderer {
  private readonly buffer: HTMLCanvasElement;
  private readonly bufCtx: CanvasRenderingContext2D;
  private readonly shadowBuf: HTMLCanvasElement;
  private readonly shadowCtx: CanvasRenderingContext2D;

  constructor() {
    this.buffer = document.createElement('canvas');
    this.buffer.width = 512;
    this.buffer.height = 1024;
    const bCtx = this.buffer.getContext('2d');
    if (!bCtx) throw new Error('HandRenderer buffer unavailable');
    this.bufCtx = bCtx;

    this.shadowBuf = document.createElement('canvas');
    this.shadowBuf.width = 256;
    this.shadowBuf.height = 256;
    const sCtx = this.shadowBuf.getContext('2d');
    if (!sCtx) throw new Error('HandRenderer shadow buffer unavailable');
    this.shadowCtx = sCtx;
  }

  /**
   * Composes the hand (with opaque gripBlend transition and dynamic sleeveDrop
   * extending cleanly below stageHeight + 24px) into an offscreen buffer.
   */
  private composeHandBuffer(
    handOpen: HandDrawable,
    handGrip: HandDrawable,
    gripBlend: number,
    extraSleeveSrcPx: number
  ): { width: number; height: number } {
    const totalH = Math.ceil(HAND_SRC_H + Math.max(0, extraSleeveSrcPx));
    if (this.buffer.width !== HAND_SRC_W || this.buffer.height !== totalH) {
      this.buffer.width = HAND_SRC_W;
      this.buffer.height = totalH;
    }

    const g = this.bufCtx;
    g.clearRect(0, 0, HAND_SRC_W, totalH);

    const drawStretchedSleeve = (img: HandDrawable) => {
      const splitY = Math.round(HAND_SRC_H * SLEEVE_SPLIT_FRAC);
      const bottomSrcH = HAND_SRC_H - splitY;
      const bottomDstH = totalH - splitY;
      // Upper hand + wrist (unstretched)
      g.drawImage(img, 0, 0, HAND_SRC_W, splitY, 0, 0, HAND_SRC_W, splitY);
      // Lower knit sleeve extended smoothly past stage bottom
      g.drawImage(
        img,
        0,
        splitY,
        HAND_SRC_W,
        bottomSrcH,
        0,
        splitY - 1,
        HAND_SRC_W,
        bottomDstH + 1
      );
    };

    const blend = clamp(gripBlend, 0, 1);
    if (blend <= 0.02) {
      drawStretchedSleeve(handOpen);
    } else if (blend >= 0.98) {
      drawStretchedSleeve(handGrip);
    } else {
      // Smooth opaque crossfade without ghost double-transparency
      const primary = blend < 0.5 ? handOpen : handGrip;
      const secondary = blend < 0.5 ? handGrip : handOpen;
      const mix = blend < 0.5 ? blend * 2 : (1 - blend) * 2;
      drawStretchedSleeve(primary);
      g.save();
      g.globalAlpha = mix * 0.88;
      g.globalCompositeOperation = 'source-atop';
      drawStretchedSleeve(secondary);
      g.restore();
      // Gently blend outer silhouette where the target pose extends beyond primary
      g.save();
      g.globalAlpha = mix * 0.6;
      g.globalCompositeOperation = 'destination-over';
      drawStretchedSleeve(secondary);
      g.restore();
    }

    return { width: HAND_SRC_W, height: totalH };
  }

  private computeTransform(pose: HandPoseState, view: StageView): HandTransform {
    return computeHandTransform(pose, view);
  }

  drawShadow(
    ctx: CanvasRenderingContext2D,
    view: StageView,
    pose: HandPoseState,
    handOpen: HandDrawable,
    handGrip: HandDrawable
  ): void {
    if (!pose.visible || pose.opacity <= 0.01) return;

    const tf = this.computeTransform(pose, view);
    const composed = this.composeHandBuffer(
      handOpen,
      handGrip,
      pose.gripBlend,
      tf.extraSleeveSrcPx
    );

    // Downsampled 1/4 shadow mask (zero ctx.filter for iOS Safari parity)
    const sw = Math.max(16, Math.round(view.width * 0.25));
    const sh = Math.max(16, Math.round(view.height * 0.25));
    if (this.shadowBuf.width !== sw || this.shadowBuf.height !== sh) {
      this.shadowBuf.width = sw;
      this.shadowBuf.height = sh;
    }

    const sCtx = this.shadowCtx;
    sCtx.clearRect(0, 0, sw, sh);
    sCtx.save();
    sCtx.scale(0.25, 0.25);
    const offsetX = (8 + pose.altitude * 28) * view.scale;
    const offsetY = (10 + pose.altitude * 32) * view.scale;
    sCtx.translate(tf.x + offsetX, tf.y + offsetY);
    sCtx.rotate(pose.yaw);
    sCtx.scale(tf.pxPerSrc, tf.pxPerSrc);
    sCtx.drawImage(this.buffer, -tf.pivotX, -tf.pivotY, composed.width, composed.height);
    sCtx.globalCompositeOperation = 'source-in';
    sCtx.fillStyle = '#332013';
    sCtx.fillRect(-tf.pivotX - 40, -tf.pivotY - 40, composed.width + 80, composed.height + 80);
    sCtx.restore();

    // 4-tap bilinear softened shadow composite
    const spread = (3.5 + pose.altitude * 11) * view.scale;
    const alpha = lerp(0.22, 0.075, pose.altitude) * pose.opacity;

    ctx.save();
    ctx.globalAlpha = alpha * 0.28;
    ctx.drawImage(this.shadowBuf, -spread, -spread * 0.7, view.width, view.height);
    ctx.drawImage(this.shadowBuf, spread, -spread * 0.7, view.width, view.height);
    ctx.drawImage(this.shadowBuf, -spread, spread, view.width, view.height);
    ctx.drawImage(this.shadowBuf, spread, spread, view.width, view.height);
    ctx.restore();
  }

  drawHand(
    ctx: CanvasRenderingContext2D,
    view: StageView,
    pose: HandPoseState,
    handOpen: HandDrawable,
    handGrip: HandDrawable
  ): void {
    if (!pose.visible || pose.opacity <= 0.01) return;

    const tf = this.computeTransform(pose, view);
    const composed = this.composeHandBuffer(
      handOpen,
      handGrip,
      pose.gripBlend,
      tf.extraSleeveSrcPx
    );

    ctx.save();
    ctx.globalAlpha = clamp(pose.opacity, 0, 1);
    ctx.translate(tf.x, tf.y);
    ctx.rotate(pose.yaw);
    // Subtle perspective foreshortening when pressing gently down
    ctx.scale(tf.pxPerSrc, tf.pxPerSrc * tf.squashY);
    ctx.drawImage(this.buffer, -tf.pivotX, -tf.pivotY, composed.width, composed.height);
    ctx.restore();
  }

  /**
   * Layer 8: Subtle feathered coat-contact fur fringe along the fingertip arc
   * on short-fur, fluffy-fur, and leaf-skin species during firm contact.
   */
  drawFingertipFurFringe(
    ctx: CanvasRenderingContext2D,
    view: StageView,
    pose: HandPoseState,
    spec: PokemonSpec
  ): void {
    if (!pose.visible || pose.pressure <= 0.12 || pose.altitude >= 0.25) return;
    if (
      spec.material !== 'short-fur' &&
      spec.material !== 'fluffy-fur' &&
      spec.material !== 'leaf-skin'
    ) {
      return;
    }

    const stagePt = roomUVToStage(pose.pad, view);
    const strength =
      clamp((pose.pressure - 0.12) / 0.75, 0, 1) *
      clamp(1 - pose.altitude / 0.25, 0, 1) *
      pose.opacity;
    if (strength <= 0.02) return;

    const tuftCount = spec.material === 'fluffy-fur' ? 11 : 8;
    const span = 56 * view.scale;

    ctx.save();
    ctx.translate(stagePt.sx, stagePt.sy - 34 * view.scale);
    ctx.rotate(pose.yaw);
    ctx.strokeStyle = spec.fringeColor;
    ctx.lineCap = 'round';
    ctx.globalAlpha = (spec.material === 'fluffy-fur' ? 0.36 : 0.24) * strength;

    for (let i = 0; i < tuftCount; i++) {
      const f = i / (tuftCount - 1) - 0.5;
      const x = f * span;
      const y = f * f * 22 * view.scale;
      const len = (spec.material === 'fluffy-fur' ? 10.5 : 7.2) * view.scale;
      ctx.lineWidth = (spec.material === 'fluffy-fur' ? 2.4 : 1.7) * view.scale;
      ctx.beginPath();
      ctx.moveTo(x, y + len * 0.45);
      ctx.quadraticCurveTo(x + f * 6 * view.scale, y, x + f * 3 * view.scale, y - len * 0.65);
      ctx.stroke();
    }
    ctx.restore();
  }
}
