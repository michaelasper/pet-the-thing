import { clamp, expSmoothing } from '../core/math';

export interface ComfortInput {
  activeStroke: boolean;
  pressure: number;
  speed: number;
  reducedMotion: boolean;
}

export class ComfortModel {
  comfort = 0;
  breathPhase = 0;
  breathDepth = 1;
  airflow = 0.5;
  trillCooldown = 3.2;
  private trillPending = false;
  earTwitchTimer = 2.4;
  earTwitchSide: -1 | 1 = 1;
  earTwitchPulse = 0;

  reset(): void {
    this.comfort = 0;
    this.breathDepth = 1;
    this.trillCooldown = 3.2;
    this.trillPending = false;
    this.earTwitchTimer = 2.4;
    this.earTwitchPulse = 0;
  }

  update(dt: number, input: ComfortInput): void {
    const safeDt = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0;
    const speed = Number.isFinite(input.speed) ? Math.max(0, input.speed) : 0;
    const pressure = Number.isFinite(input.pressure) ? clamp(input.pressure, 0, 1) : 0;

    // Resting hand contributes 0 drive; moderate-speed petting is the sweet spot.
    let targetComfort = 0;
    if (input.activeStroke) {
      const speedFactor =
        clamp(speed / 0.28, 0, 1) *
        (1 - 0.35 * clamp((speed - 0.85) / 1.2, 0, 1));
      targetComfort = clamp(pressure * speedFactor, 0, 1);
    }

    const tau = targetComfort > this.comfort ? 2.4 : 4.8;
    const alpha = expSmoothing(safeDt, tau);
    this.comfort = clamp(this.comfort + (targetComfort - this.comfort) * alpha, 0, 1);

    // Breathing rhythm deepens up to +18% with comfort
    const motionScale = input.reducedMotion ? 0.45 : 1;
    const breathRate = (1.55 - 0.28 * this.comfort) * motionScale;
    this.breathPhase = (this.breathPhase + safeDt * breathRate) % (Math.PI * 2);
    this.breathDepth = 1 + 0.18 * this.comfort;
    this.airflow = 0.5 + 0.5 * Math.sin(this.breathPhase);

    // Occasional contented ear micro-twitches above comfort > 0.35
    this.earTwitchPulse *= Math.exp(-safeDt / 0.14);
    if (this.comfort > 0.35) {
      this.earTwitchTimer -= safeDt;
      if (this.earTwitchTimer <= 0) {
        this.earTwitchPulse = (0.35 + 0.55 * this.comfort) * motionScale;
        this.earTwitchSide = this.earTwitchSide === 1 ? -1 : 1;
        this.earTwitchTimer = 2.6 + Math.abs(Math.sin(this.breathPhase * 7.3)) * 2.8;
      }
    }

    // Happy micro-trills eligible above comfort > 0.55 during active stroke
    this.trillCooldown = Math.max(0, this.trillCooldown - safeDt);
    if (input.activeStroke && speed > 0.02 && this.comfort > 0.55 && this.trillCooldown <= 0) {
      this.trillPending = true;
      this.trillCooldown = 4.5 + Math.abs(Math.cos(this.breathPhase * 11.1)) * 3;
    }
  }

  consumeTrill(): boolean {
    if (!this.trillPending) return false;
    this.trillPending = false;
    return true;
  }
}
