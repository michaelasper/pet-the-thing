import { handleBlur } from './interaction';
import type {
  HandStyle,
  InteractionSession,
  PokemonId,
  PokemonSpec,
  SceneId,
} from './types';
import type {
  ActiveHandImages,
  SpeciesAssetBundle,
} from '../pokemon/assets';
import {
  getPokemonSpec,
  HAND_STYLES,
  SCENE_SPECS,
} from '../pokemon/registry';

export interface AssetLoaderLike {
  loadScene(id: SceneId): Promise<HTMLImageElement>;
  loadHandImages(style: HandStyle, spec: PokemonSpec): Promise<ActiveHandImages>;
  getCachedHandImages(style: HandStyle, spec: PokemonSpec): ActiveHandImages | null;
  loadSpecies(spec: PokemonSpec): Promise<SpeciesAssetBundle>;
}

export interface ButtonLike {
  dataset: Record<string, string | undefined>;
  setAttribute(name: string, value: string): void;
}

export interface RetryButtonLike {
  hidden: boolean;
}

export interface StageElementLike {
  dataset: Record<string, string | undefined>;
  setAttribute(name: string, value: string): void;
}

export interface SwitchControllerDeps {
  initialPokemon: PokemonId;
  initialScene: SceneId;
  initialHandStyle: HandStyle;
  assets: AssetLoaderLike;
  stage: StageElementLike;
  retryBtn: RetryButtonLike;
  choiceButtons: readonly ButtonLike[];
  sceneButtons: readonly ButtonLike[];
  handButtons: readonly ButtonLike[];
  syncUrlParam: (key: string, value: string) => void;
  persistPreferences: (prefs: { scene: SceneId; handStyle: HandStyle }) => void;
  announce: (message: string) => void;
  onSpeciesCommitted: (spec: PokemonSpec, assets: SpeciesAssetBundle) => void;
}

export class SwitchController {
  private _currentId: PokemonId;
  private _selectedId: PokemonId;
  private _retryPokemonId: PokemonId;
  private _spec: PokemonSpec;
  private _currentScene: SceneId;
  private _selectedScene: SceneId;
  private _currentHandStyle: HandStyle;
  private _selectedHandStyle: HandStyle;

  private _sceneImage: HTMLImageElement | null = null;
  private _handImages: ActiveHandImages | null = null;
  private _speciesAssets: SpeciesAssetBundle | null = null;
  private _ready = false;

  private loadTicket = 0;
  private sceneTicket = 0;
  private handTicket = 0;

  constructor(private readonly deps: SwitchControllerDeps) {
    this._currentId = deps.initialPokemon;
    this._selectedId = deps.initialPokemon;
    this._retryPokemonId = deps.initialPokemon;
    this._spec = getPokemonSpec(deps.initialPokemon);
    this._currentScene = deps.initialScene;
    this._selectedScene = deps.initialScene;
    this._currentHandStyle = deps.initialHandStyle;
    this._selectedHandStyle = deps.initialHandStyle;
  }

  get currentId(): PokemonId {
    return this._currentId;
  }

  get selectedId(): PokemonId {
    return this._selectedId;
  }

  get retryPokemonId(): PokemonId {
    return this._retryPokemonId;
  }

  get spec(): PokemonSpec {
    return this._spec;
  }

  get currentScene(): SceneId {
    return this._currentScene;
  }

  get selectedScene(): SceneId {
    return this._selectedScene;
  }

  get currentHandStyle(): HandStyle {
    return this._currentHandStyle;
  }

  get selectedHandStyle(): HandStyle {
    return this._selectedHandStyle;
  }

  get sceneImage(): HTMLImageElement | null {
    return this._sceneImage;
  }

  get handImages(): ActiveHandImages | null {
    return this._handImages;
  }

  get speciesAssets(): SpeciesAssetBundle | null {
    return this._speciesAssets;
  }

  get ready(): boolean {
    return this._ready;
  }

  syncChoiceButtons(): void {
    for (const btn of this.deps.choiceButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.pokemon === this._selectedId));
    }
  }

  syncSceneButtons(): void {
    for (const btn of this.deps.sceneButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.scene === this._selectedScene));
    }
  }

  syncHandButtons(): void {
    for (const btn of this.deps.handButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.hand === this._selectedHandStyle));
    }
  }

  syncInitialUI(): void {
    this.syncChoiceButtons();
    this.deps.stage.setAttribute('aria-label', `Pet ${this._spec.name}`);
    this.syncSceneButtons();
    this.syncHandButtons();
  }

  private persistPreferences(): void {
    this.deps.persistPreferences({
      scene: this._currentScene,
      handStyle: this._currentHandStyle,
    });
  }

  async applyScene(
    nextScene: SceneId,
    persist: boolean,
    announceChange = true
  ): Promise<void> {
    const ticket = ++this.sceneTicket;
    this._selectedScene = nextScene;
    this.syncSceneButtons();

    try {
      const img = await this.deps.assets.loadScene(nextScene);
      if (ticket !== this.sceneTicket) return;
      this._sceneImage = img;
      this._currentScene = nextScene;
      if (persist) {
        this.persistPreferences();
        this.deps.syncUrlParam('scene', nextScene);
      }
      if (announceChange) {
        this.deps.announce(`Scene: ${SCENE_SPECS[nextScene].label}`);
      }
    } catch {
      if (ticket !== this.sceneTicket) return;
      if (this._sceneImage !== null) {
        this._selectedScene = this._currentScene;
        this.syncSceneButtons();
      }
      this.deps.announce(`Could not load ${SCENE_SPECS[nextScene].label} scene.`);
    }
  }

  async applyHandStyle(
    nextStyle: HandStyle,
    persist: boolean,
    announceChange = true
  ): Promise<void> {
    const ticket = ++this.handTicket;
    this._selectedHandStyle = nextStyle;
    this.syncHandButtons();

    try {
      const loaded = await this.deps.assets.loadHandImages(nextStyle, this._spec);
      if (ticket !== this.handTicket) return;
      this._handImages =
        this.deps.assets.getCachedHandImages(nextStyle, this._spec) ?? loaded;
      this._currentHandStyle = nextStyle;
      if (persist) {
        this.persistPreferences();
        this.deps.syncUrlParam('hand', nextStyle);
      }
      if (announceChange) {
        this.deps.announce(`Hand: ${HAND_STYLES[nextStyle].label}`);
      }
    } catch {
      if (ticket !== this.handTicket) return;
      if (this._handImages !== null) {
        this._selectedHandStyle = this._currentHandStyle;
        this.syncHandButtons();
      }
      this.deps.announce(`Could not load ${HAND_STYLES[nextStyle].label} hand.`);
    }
  }

  async loadAndActivate(id: PokemonId, syncUrl: boolean): Promise<void> {
    const ticket = ++this.loadTicket;
    const reqScene = this._selectedScene;
    const reqHandStyle = this._selectedHandStyle;
    const reqSceneTicket = this.sceneTicket;
    const reqHandTicket = this.handTicket;
    const nextSpec = getPokemonSpec(id);
    this._retryPokemonId = id;
    this._selectedId = id;
    this.syncChoiceButtons();

    this.deps.retryBtn.hidden = true;
    try {
      const [loadedScene, loadedHand, spAssets] = await Promise.all([
        this.deps.assets.loadScene(reqScene),
        this.deps.assets.loadHandImages(reqHandStyle, nextSpec),
        this.deps.assets.loadSpecies(nextSpec),
      ]);
      if (ticket !== this.loadTicket) return;

      // Commit spec & assets atomically so rAF never pairs nextSpec with previous species' texture
      this._currentId = id;
      this._selectedId = id;
      this._spec = nextSpec;
      this._speciesAssets = spAssets;
      this.syncChoiceButtons();
      this.deps.stage.setAttribute('aria-label', `Pet ${nextSpec.name}`);
      if (syncUrl) {
        this.deps.syncUrlParam('pokemon', id);
      }

      if (this._sceneImage === null || reqSceneTicket === this.sceneTicket) {
        this._sceneImage = loadedScene;
        this._currentScene = reqScene;
      }

      if (this._handImages === null || reqHandTicket === this.handTicket) {
        this._handImages =
          this.deps.assets.getCachedHandImages(reqHandStyle, nextSpec) ?? loadedHand;
        this._currentHandStyle = reqHandStyle;
      } else {
        const refreshed = this.deps.assets.getCachedHandImages(
          this._currentHandStyle,
          nextSpec
        );
        if (refreshed) {
          this._handImages = refreshed;
        } else if (this._selectedHandStyle === this._currentHandStyle) {
          void this.applyHandStyle(this._currentHandStyle, false, false);
        }
      }

      this.deps.onSpeciesCommitted(nextSpec, spAssets);
      this._ready = true;
      this.deps.stage.dataset.ready = 'true';
      this.deps.announce(`${nextSpec.name} is ready to pet.`);
    } catch {
      if (ticket !== this.loadTicket) return;
      if (this._ready) {
        this._selectedId = this._currentId;
        this.syncChoiceButtons();
      }
      this.deps.retryBtn.hidden = false;
      this.deps.announce(`Could not load ${nextSpec.name}. Press Retry to try again.`);
    }
  }

  handleChoiceClick(id: PokemonId): Promise<void> {
    if (id === this._selectedId && id === this._currentId && this._ready) {
      return Promise.resolve();
    }
    return this.loadAndActivate(id, true);
  }

  handleRetryClick(): Promise<void> {
    return this.loadAndActivate(this._retryPokemonId, true);
  }

  handleSceneClick(nextScene: SceneId): Promise<void> {
    if (
      nextScene === this._selectedScene &&
      nextScene === this._currentScene &&
      this._sceneImage !== null
    ) {
      return Promise.resolve();
    }
    return this.applyScene(nextScene, true);
  }

  handleHandClick(nextStyle: HandStyle): Promise<void> {
    if (
      nextStyle === this._selectedHandStyle &&
      nextStyle === this._currentHandStyle &&
      this._handImages !== null
    ) {
      return Promise.resolve();
    }
    return this.applyHandStyle(nextStyle, true);
  }
}

export function handleStageBlur(
  session: InteractionSession,
  currentAltitude: number
): boolean {
  if (session.heldKey === null) return false;
  handleBlur(session, currentAltitude);
  return true;
}

export interface ExpandButtonSyncInput {
  viewer: { classList: { contains(token: string): boolean } };
  expandBtn: {
    querySelector(
      selector: string
    ): { setAttribute(name: string, value: string): void } | null;
    setAttribute(name: string, value: string): void;
  };
  documentElement: { classList: { toggle(token: string, force?: boolean): boolean } };
  fullscreenElement: unknown;
  isMobilePortrait: boolean;
}

export function syncExpandButtonState(input: ExpandButtonSyncInput): boolean {
  const isLandscape = input.viewer.classList.contains('landscape');
  const isFull =
    isLandscape ||
    input.fullscreenElement === input.viewer ||
    input.viewer.classList.contains('is-full');
  const useRotateIcon = !isFull && input.isMobilePortrait;
  const useEl = input.expandBtn.querySelector('use');
  if (useEl) {
    useEl.setAttribute(
      'href',
      isFull ? '#exit' : useRotateIcon ? '#rotate' : '#full'
    );
  }
  input.expandBtn.setAttribute('aria-pressed', String(isFull));
  input.expandBtn.setAttribute(
    'aria-label',
    input.isMobilePortrait ? 'Landscape view' : 'Fullscreen'
  );
  input.documentElement.classList.toggle('is-full-page', isFull);
  return isFull;
}
