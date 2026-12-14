import { SoundEngine } from './audio/soundEngine';
import {
  createSession,
  handleBlur,
  handleKeyDown,
  handleKeyUp,
  handlePointerDown,
  handlePointerLeave,
  handlePointerMoveOrEnter,
  handlePointerRelease,
  resetSession,
  stepInteraction,
  type InteractionContext,
  type PointerEventInput,
  type PointerEventKind,
} from './core/interaction';
import {
  clamp,
  clientToStage,
  computeStageView,
  expSmoothing,
  isoLen,
  lerp,
  stageToRoomUV,
} from './core/math';
import {
  parseHandStyle,
  parseSceneId,
  resolveInitialPreferences,
  savePreferences,
} from './core/preferences';
import {
  createProportionsState,
  loadProportions,
  saveProportions,
  type StorageLike,
} from './core/proportions';
import type {
  AppDebugSnapshot,
  HandStyle,
  PokemonId,
  ProportionsState,
  SceneId,
  StageView,
  ThemeMode,
  Vec2,
} from './core/types';
import { BodyMesh } from './physics/bodyMesh';
import { ComfortModel } from './physics/comfort';
import { ElectricField } from './physics/electric';
import { TailPhysics } from './physics/tailPhysics';
import {
  AssetStore,
  type ActiveHandImages,
  type SpeciesAssetBundle,
} from './pokemon/assets';
import { ComfortParticles } from './pokemon/particles';
import {
  getPokemonSpec,
  HAND_STYLES,
  parsePokemonId,
  SCENE_SPECS,
} from './pokemon/registry';
import type { HandPoseState } from './render/handRenderer';
import { StageRenderer } from './render/stageRenderer';

const THEME_STORAGE_KEY = 'pet-the-pokemon-theme';
const DPR_LADDER = [2, 1.5, 1.25, 1] as const;

declare global {
  interface Window {
    __petApp?: {
      getState(): AppDebugSnapshot;
      getSnapshot(): AppDebugSnapshot;
      selectPokemon(id: PokemonId): void;
      setScene(scene: SceneId): void;
      setHandStyle(handStyle: HandStyle): void;
      setProportions(sizeStep: number, widthStep: number): void;
      setTheme(theme: ThemeMode): void;
    };
  }
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
}

function syncUrlParam(key: string, value: string): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set(key, value);
    window.history.replaceState(null, '', url.toString());
  } catch {
    // Ignore history API restrictions in sandboxed/file contexts.
  }
}

function getSafeStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function bindTapButton(button: HTMLButtonElement, onActivate: () => void): void {
  button.addEventListener('click', () => {
    onActivate();
  });
}

function main(): void {
  const root = document.documentElement;
  const viewer = getEl<HTMLElement>('viewer');
  const stage = getEl<HTMLDivElement>('stage');
  const canvas = getEl<HTMLCanvasElement>('scene');
  const retryBtn = getEl<HTMLButtonElement>('retry');
  const themeBtn = getEl<HTMLButtonElement>('theme');
  const soundBtn = getEl<HTMLButtonElement>('sound');
  const expandBtn = getEl<HTMLButtonElement>('expand');
  const propToggle = getEl<HTMLButtonElement>('proportions-toggle');
  const propPanel = getEl<HTMLDivElement>('proportions-panel');
  const sizeSlider = getEl<HTMLInputElement>('pokemon-size');
  const widthSlider = getEl<HTMLInputElement>('pokemon-width');
  const notice = getEl<HTMLParagraphElement>('notice');
  const choiceButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('.choices button[data-pokemon]')
  );
  const sceneButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#proportions-panel button[data-scene]')
  );
  const handButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#proportions-panel button[data-hand]')
  );

  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('2D Canvas context unavailable');

  const portraitMedia = window.matchMedia('(orientation: portrait)');
  const coarseMedia = window.matchMedia('(any-pointer: coarse)');
  const reducedMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
  const storage = getSafeStorage();

  // State
  let theme: ThemeMode = root.dataset.theme === 'dark' ? 'dark' : 'light';
  let currentId: PokemonId = parsePokemonId(
    new URLSearchParams(window.location.search).get('pokemon')
  );
  let selectedId: PokemonId = currentId;
  let spec = getPokemonSpec(currentId);
  const initialPrefs = resolveInitialPreferences(window.location.search, storage);
  let currentScene: SceneId = initialPrefs.scene;
  let selectedScene: SceneId = currentScene;
  let currentHandStyle: HandStyle = initialPrefs.handStyle;
  let selectedHandStyle: HandStyle = currentHandStyle;
  let proportions: ProportionsState = loadProportions(storage);

  const session = createSession(spec);
  const mesh = new BodyMesh();
  const tail = new TailPhysics();
  const comfort = new ComfortModel();
  const electric = new ElectricField();
  const particles = new ComfortParticles();
  const assets = new AssetStore();
  const renderer = new StageRenderer();
  const sound = new SoundEngine();

  let sceneImage: HTMLImageElement | null = null;
  let handImages: ActiveHandImages | null = null;
  let speciesAssets: SpeciesAssetBundle | null = null;
  let loadTicket = 0;
  let sceneTicket = 0;
  let handTicket = 0;
  let ready = false;

  // Monotonic DPR ladder state
  const nativeCapDpr = Math.min(window.devicePixelRatio || 1, 2);
  let dprIndex = DPR_LADDER.findIndex((d) => d <= nativeCapDpr + 0.01);
  if (dprIndex < 0) dprIndex = DPR_LADDER.length - 1;
  let lastResizeWidth = 0;
  let lastResizeHeight = 0;
  const frameTimes: number[] = [];
  let activePerfElapsed = 0;

  let view: StageView = computeStageView(
    { left: 0, top: 0, right: 900, bottom: 554, width: 900, height: 554 },
    false,
    0,
    Math.min(nativeCapDpr, DPR_LADDER[dprIndex] ?? 1)
  );

  // Hand kinematics state
  let handPressure = 0.88;
  let handAltitude = 0;
  let handGripBlend = 0;
  let handYaw = 0;
  let handOpacity = 1;
  let prevPad: Vec2 = { ...spec.homePad };
  let strokeVelU = 0;
  let strokeVelV = 0;
  let smoothedSpeed = 0;
  let simTime = 0;

  function announce(message: string): void {
    notice.textContent = message;
  }

  function applyTheme(next: ThemeMode, persist = true): void {
    theme = next;
    root.dataset.theme = theme;
    themeBtn.setAttribute('aria-checked', String(theme === 'dark'));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#101722' : '#fbf5ec');
    }
    if (persist) {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, theme);
      } catch {
        // Ignore private mode storage errors.
      }
      syncUrlParam('theme', theme);
    }
  }

  function syncProportionsUI(): void {
    sizeSlider.value = String(proportions.sizeStep);
    sizeSlider.setAttribute('aria-valuetext', `${proportions.sizePercent}%`);
    widthSlider.value = String(proportions.widthStep);
    widthSlider.setAttribute('aria-valuetext', `${proportions.widthPercent}%`);
  }

  function setProportions(sizeStep: number, widthStep: number): void {
    proportions = createProportionsState(sizeStep, widthStep);
    syncProportionsUI();
    try {
      saveProportions(window.localStorage, proportions);
    } catch {
      // Ignore storage access errors.
    }
  }

  function syncChoiceButtons(): void {
    for (const btn of choiceButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.pokemon === selectedId));
    }
  }

  function syncSceneButtons(): void {
    for (const btn of sceneButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.scene === selectedScene));
    }
  }

  function syncHandButtons(): void {
    for (const btn of handButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.hand === selectedHandStyle));
    }
  }

  function persistPreferences(): void {
    savePreferences(storage, {
      scene: currentScene,
      handStyle: currentHandStyle,
    });
  }

  async function applyScene(
    nextScene: SceneId,
    persist: boolean,
    announceChange = true
  ): Promise<void> {
    const ticket = ++sceneTicket;
    selectedScene = nextScene;
    syncSceneButtons();

    try {
      const img = await assets.loadScene(nextScene);
      if (ticket !== sceneTicket) return;
      sceneImage = img;
      currentScene = nextScene;
      if (persist) {
        persistPreferences();
        syncUrlParam('scene', nextScene);
      }
      if (announceChange) {
        announce(`Scene: ${SCENE_SPECS[nextScene].label}`);
      }
    } catch {
      if (ticket !== sceneTicket) return;
      if (sceneImage !== null) {
        selectedScene = currentScene;
        syncSceneButtons();
      }
      announce(`Could not load ${SCENE_SPECS[nextScene].label} scene.`);
    }
  }

  async function applyHandStyle(
    nextStyle: HandStyle,
    persist: boolean,
    announceChange = true
  ): Promise<void> {
    const ticket = ++handTicket;
    selectedHandStyle = nextStyle;
    syncHandButtons();

    try {
      const loaded = await assets.loadHandImages(nextStyle, spec);
      if (ticket !== handTicket) return;
      handImages = assets.getCachedHandImages(nextStyle, spec) ?? loaded;
      currentHandStyle = nextStyle;
      if (persist) {
        persistPreferences();
        syncUrlParam('hand', nextStyle);
      }
      if (announceChange) {
        announce(`Hand: ${HAND_STYLES[nextStyle].label}`);
      }
    } catch {
      if (ticket !== handTicket) return;
      if (handImages !== null) {
        selectedHandStyle = currentHandStyle;
        syncHandButtons();
      }
      announce(`Could not load ${HAND_STYLES[nextStyle].label} hand.`);
    }
  }

  function measureView(forceResizeReset = false): void {
    const rect = stage.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const isCssRotated =
      viewer.classList.contains('landscape') && portraitMedia.matches;
    const topCrop = Number(
      getComputedStyle(stage).getPropertyValue('--top-crop') || '0'
    );

    const logW = isCssRotated ? rect.height : rect.width;
    const logH = isCssRotated ? rect.width : rect.height;
    if (
      forceResizeReset ||
      (lastResizeWidth > 0 &&
        (Math.abs(logW - lastResizeWidth) / lastResizeWidth > 0.15 ||
          Math.abs(logH - lastResizeHeight) / lastResizeHeight > 0.15))
    ) {
      dprIndex = DPR_LADDER.findIndex((d) => d <= nativeCapDpr + 0.01);
      if (dprIndex < 0) dprIndex = DPR_LADDER.length - 1;
      frameTimes.length = 0;
      activePerfElapsed = 0;
    }
    lastResizeWidth = logW;
    lastResizeHeight = logH;

    const currentDpr = Math.min(nativeCapDpr, DPR_LADDER[dprIndex] ?? 1);
    view = computeStageView(rect, isCssRotated, topCrop, currentDpr);

    const backingW = Math.max(1, Math.round(view.width * view.dpr));
    const backingH = Math.max(1, Math.round(view.height * view.dpr));
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }
  }

  function makeInteractionContext(): InteractionContext {
    return {
      spec,
      proportions,
      tail: tail.getInteractionInfo(),
      hitTester: {
        testBody(roomUV, allowMargin) {
          if (speciesAssets) {
            return speciesAssets.silhouette.testBody(
              roomUV,
              spec,
              proportions,
              allowMargin
            );
          }
          const m = allowMargin ? 0.03 : 0;
          const inside =
            roomUV.u >= spec.bounds.uMin - m &&
            roomUV.u <= spec.bounds.uMax + m &&
            roomUV.v >= spec.bounds.vMin - m &&
            roomUV.v <= spec.bounds.vMax + m;
          return {
            inside,
            snappedUV: roomUV,
            edgeDistance: inside ? 0.02 : -0.02,
          };
        },
      },
      currentAltitude: handAltitude,
    };
  }

  async function loadAndActivate(id: PokemonId, syncUrl: boolean): Promise<void> {
    const ticket = ++loadTicket;
    const reqScene = selectedScene;
    const reqHandStyle = selectedHandStyle;
    const reqSceneTicket = sceneTicket;
    const reqHandTicket = handTicket;
    const nextSpec = getPokemonSpec(id);
    selectedId = id;
    syncChoiceButtons();
    if (syncUrl) {
      syncUrlParam('pokemon', id);
    }

    retryBtn.hidden = true;
    try {
      const [loadedScene, loadedHand, spAssets] = await Promise.all([
        assets.loadScene(reqScene),
        assets.loadHandImages(reqHandStyle, nextSpec),
        assets.loadSpecies(nextSpec),
      ]);
      if (ticket !== loadTicket) return;

      // Commit spec & assets atomically so rAF never pairs nextSpec with previous species' texture
      currentId = id;
      spec = nextSpec;
      speciesAssets = spAssets;
      stage.setAttribute('aria-label', `Pet ${spec.name}`);

      if (sceneImage === null || reqSceneTicket === sceneTicket) {
        sceneImage = loadedScene;
        currentScene = reqScene;
      }

      if (handImages === null || reqHandTicket === handTicket) {
        handImages =
          assets.getCachedHandImages(reqHandStyle, nextSpec) ?? loadedHand;
        currentHandStyle = reqHandStyle;
      } else {
        void applyHandStyle(selectedHandStyle, false, false);
      }

      resetSession(session, nextSpec);
      comfort.reset();
      electric.reset();
      particles.reset();
      mesh.configureSpecies(nextSpec);

      // Run one rest mesh update so socketUV is accurate before configuring tail
      mesh.update(0, nextSpec, proportions, {
        pad: nextSpec.homePad,
        activeBodyContact: false,
        pressure: 0,
        velU: 0,
        velV: 0,
        breathPhase: 0,
        breathDepth: 1,
        comfort: 0,
        earTwitchSide: 1,
        earTwitchPulse: 0,
        reducedMotion: reducedMotionMedia.matches,
      });

      const socketPos =
        nextSpec.secondary.topology === 'rear-tail'
          ? mesh.sampleMesh(nextSpec.secondary.socketUV)
          : nextSpec.homePad;
      tail.configureSpecies(nextSpec, socketPos, proportions);

      handPressure = 0.88;
      handAltitude = 0;
      handGripBlend = 0;
      handYaw = 0;
      handOpacity = 1;
      prevPad = { ...nextSpec.homePad };
      strokeVelU = 0;
      strokeVelV = 0;
      smoothedSpeed = 0;

      ready = true;
      stage.dataset.ready = 'true';
      announce(`${nextSpec.name} is ready to pet.`);
    } catch {
      if (ticket !== loadTicket) return;
      retryBtn.hidden = false;
      announce(`Could not load ${nextSpec.name}. Press Retry to try again.`);
    }
  }

  // Pointer event adapter (strict Carbon-verified button & capture guards)
  function buildPointerInput(
    type: PointerEventKind,
    e: PointerEvent
  ): PointerEventInput {
    const rect = stage.getBoundingClientRect();
    const isTouch = e.pointerType === 'touch';
    const stagePt = clientToStage(e.clientX, e.clientY, rect, view, isTouch);
    const roomUV = stageToRoomUV(stagePt.sx, stagePt.sy, view);
    const targetEl = e.target instanceof Element ? e.target : null;
    const isInsideButton = Boolean(targetEl?.closest('button'));

    return {
      type,
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      button: e.button,
      buttons: e.buttons,
      pressure: e.pressure,
      clientX: e.clientX,
      clientY: e.clientY,
      isInsideButton,
      roomUV,
    };
  }

  stage.addEventListener('pointerdown', (e) => {
    if (!ready) return;
    const input = buildPointerInput('pointerdown', e);
    const { capturePointerId } = handlePointerDown(
      session,
      input,
      makeInteractionContext()
    );
    if (capturePointerId !== null) {
      try {
        stage.setPointerCapture(capturePointerId);
      } catch {
        // Ignore unsupported synthetic pointer capture.
      }
    }
  });

  stage.addEventListener('pointerenter', (e) => {
    if (!ready) return;
    handlePointerMoveOrEnter(
      session,
      buildPointerInput('pointerenter', e),
      makeInteractionContext()
    );
  });

  stage.addEventListener('pointermove', (e) => {
    if (!ready) return;
    handlePointerMoveOrEnter(
      session,
      buildPointerInput('pointermove', e),
      makeInteractionContext()
    );
  });

  const onRelease = (e: PointerEvent) => {
    // Never check e.target.closest('button') on release events!
    handlePointerRelease(session, e.pointerId, e.pointerType, handAltitude);
  };
  stage.addEventListener('pointerup', onRelease);
  stage.addEventListener('pointercancel', onRelease);
  stage.addEventListener('lostpointercapture', onRelease);

  stage.addEventListener('pointerleave', (e) => {
    handlePointerLeave(session, e.pointerType, handAltitude);
  });

  // Keyboard interactions on #stage
  stage.addEventListener('keydown', (e) => {
    if (!ready) return;
    const handled = handleKeyDown(
      session,
      e.key,
      { repeat: e.repeat, isStageTarget: e.target === stage },
      makeInteractionContext()
    );
    if (handled) {
      e.preventDefault();
    }
  });

  window.addEventListener('keyup', (e) => {
    handleKeyUp(session, e.key, handAltitude);
  });

  window.addEventListener('blur', () => {
    handleBlur(session, handAltitude);
  });

  stage.addEventListener('blur', () => {
    if (session.heldKey !== null) {
      handleBlur(session, handAltitude);
    }
  });

  // Global Escape closes popover or exits fullscreen/landscape
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!propPanel.hidden) {
      propPanel.hidden = true;
      propToggle.setAttribute('aria-expanded', 'false');
      propToggle.focus();
      return;
    }
    if (viewer.classList.contains('landscape')) {
      toggleExpand();
    } else if (viewer.classList.contains('is-full')) {
      toggleExpand();
    }
  });

  // Swatch buttons
  for (const btn of choiceButtons) {
    const id = parsePokemonId(btn.dataset.pokemon);
    bindTapButton(btn, () => {
      if (id === selectedId && id === currentId && ready) return;
      void loadAndActivate(id, true);
    });
  }

  // Retry button
  bindTapButton(retryBtn, () => {
    void loadAndActivate(selectedId, false);
  });

  // Theme switch
  bindTapButton(themeBtn, () => {
    applyTheme(theme === 'dark' ? 'light' : 'dark', true);
    announce(theme === 'dark' ? 'Moonlight mode enabled.' : 'Daylight mode enabled.');
  });

  // Proportions popover
  const closeProportions = () => {
    if (!propPanel.hidden) {
      propPanel.hidden = true;
      propToggle.setAttribute('aria-expanded', 'false');
    }
  };

  bindTapButton(propToggle, () => {
    const willOpen = propPanel.hidden;
    propPanel.hidden = !willOpen;
    propToggle.setAttribute('aria-expanded', String(willOpen));
  });

  document.addEventListener('pointerdown', (e) => {
    if (propPanel.hidden) return;
    const target = e.target instanceof Node ? e.target : null;
    if (target && !propPanel.contains(target) && !propToggle.contains(target)) {
      closeProportions();
    }
  });

  sizeSlider.addEventListener('input', () => {
    setProportions(Number(sizeSlider.value), proportions.widthStep);
  });

  widthSlider.addEventListener('input', () => {
    setProportions(proportions.sizeStep, Number(widthSlider.value));
  });

  for (const btn of sceneButtons) {
    const nextScene = parseSceneId(btn.dataset.scene);
    bindTapButton(btn, () => {
      if (nextScene === selectedScene && nextScene === currentScene && sceneImage !== null) {
        return;
      }
      void applyScene(nextScene, true);
    });
  }

  for (const btn of handButtons) {
    const nextStyle = parseHandStyle(btn.dataset.hand);
    bindTapButton(btn, () => {
      if (
        nextStyle === selectedHandStyle &&
        nextStyle === currentHandStyle &&
        handImages !== null
      ) {
        return;
      }
      void applyHandStyle(nextStyle, true);
    });
  }

  // Sound toggle (gesture-unlocked Web Audio)
  bindTapButton(soundBtn, () => {
    void sound.toggle(spec).then((enabled) => {
      soundBtn.setAttribute('aria-checked', String(enabled));
      announce(enabled ? 'Audio enabled.' : 'Audio muted.');
    });
  });

  // Fullscreen / Mobile Landscape toggle
  const syncExpandIcon = () => {
    const isLandscape = viewer.classList.contains('landscape');
    const isFull =
      isLandscape ||
      document.fullscreenElement === viewer ||
      viewer.classList.contains('is-full');
    const mobile = coarseMedia.matches && portraitMedia.matches;
    const useRotateIcon = !isFull && mobile;
    const useEl = expandBtn.querySelector('use');
    if (useEl) {
      useEl.setAttribute(
        'href',
        isFull ? '#exit' : useRotateIcon ? '#rotate' : '#full'
      );
    }
    expandBtn.setAttribute('aria-pressed', String(isFull));
    expandBtn.setAttribute('aria-label', mobile ? 'Landscape view' : 'Fullscreen');
    document.documentElement.classList.toggle('is-full-page', isFull);
    measureView(true);
  };

  const toggleExpand = () => {
    if (viewer.classList.contains('landscape')) {
      viewer.classList.remove('landscape');
      try {
        screen.orientation?.unlock?.();
      } catch {
        // Ignore unsupported orientation API.
      }
      syncExpandIcon();
      return;
    }

    if (document.fullscreenElement === viewer) {
      void document.exitFullscreen?.().catch(() => {});
      return;
    }

    if (viewer.classList.contains('is-full')) {
      viewer.classList.remove('is-full');
      syncExpandIcon();
      return;
    }

    if (coarseMedia.matches && portraitMedia.matches) {
      viewer.classList.add('landscape');
      syncExpandIcon();
      try {
        const ori = screen.orientation as unknown as {
          lock?: (mode: string) => Promise<void>;
        };
        void ori?.lock?.('landscape')?.catch(() => {});
      } catch {
        // CSS rotated landscape works without native orientation lock.
      }
      return;
    }

    if (viewer.requestFullscreen) {
      void viewer.requestFullscreen().catch(() => {
        viewer.classList.add('is-full');
        syncExpandIcon();
      });
    } else {
      viewer.classList.add('is-full');
      syncExpandIcon();
    }
  };

  bindTapButton(expandBtn, toggleExpand);
  document.addEventListener('fullscreenchange', syncExpandIcon);
  portraitMedia.addEventListener('change', syncExpandIcon);

  // ResizeObserver for crisp stage metrics
  const resizeObserver = new ResizeObserver(() => measureView(false));
  resizeObserver.observe(stage);

  // Init UI states
  applyTheme(theme, false);
  syncProportionsUI();
  syncChoiceButtons();
  stage.setAttribute('aria-label', `Pet ${spec.name}`);
  syncSceneButtons();
  syncHandButtons();
  syncExpandIcon();
  measureView(true);

  const getStateSnapshot = (): AppDebugSnapshot => {
    const m = session.mode;
    return {
      pokemon: currentId,
      scene: currentScene,
      handStyle: currentHandStyle,
      theme,
      mode: m.kind,
      pad: m.kind === 'away' ? null : { u: m.pad.u, v: m.pad.v },
      pressure: handPressure,
      altitude: handAltitude,
      comfort: comfort.comfort,
      staticCharge: electric.staticCharge,
      activeElectricArcs: electric.activeArcCount,
      proportions: {
        sizeStep: proportions.sizeStep,
        widthStep: proportions.widthStep,
        sizePercent: proportions.sizePercent,
        widthPercent: proportions.widthPercent,
      },
      soundEnabled: sound.isEnabled,
      rendererKind: renderer.rendererKind,
      ready,
    };
  };

  // Expose read-only verification hook for headless Chrome E2E assertions
  window.__petApp = {
    getState: getStateSnapshot,
    getSnapshot: getStateSnapshot,
    selectPokemon(id: PokemonId) {
      void loadAndActivate(parsePokemonId(id), true);
    },
    setScene(scene: SceneId) {
      void applyScene(parseSceneId(scene), true);
    },
    setHandStyle(handStyle: HandStyle) {
      void applyHandStyle(parseHandStyle(handStyle), true);
    },
    setProportions(sizeStep: number, widthStep: number) {
      setProportions(sizeStep, widthStep);
    },
    setTheme(nextTheme: ThemeMode) {
      applyTheme(nextTheme, true);
    },
  };

  // Load initial companion (Pikachu by default)
  void loadAndActivate(currentId, false);

  // Main animation loop
  let lastTs = performance.now();

  const tick = (now: number) => {
    const rawDtMs = now - lastTs;
    lastTs = now;
    const dt = clamp(rawDtMs / 1000, 0.001, 0.05);
    simTime += dt;

    if (ready && sceneImage && handImages && speciesAssets) {
      const reducedMotion = reducedMotionMedia.matches;
      const interactionCtx = makeInteractionContext();
      stepInteraction(session, dt, interactionCtx, reducedMotion);

      const m = session.mode;
      const activeStroke = m.kind === 'stroke-body' || m.kind === 'stroke-tail';
      const strokingTail = m.kind === 'stroke-tail';
      const activeBodyContact = m.kind === 'stroke-body';
      const currentPad = m.kind === 'away' ? null : m.pad;

      stage.dataset.over = String(activeStroke);
      stage.dataset.pressed = String(
        activeStroke && (session.activePointerId !== null || session.heldKey !== null)
      );

      // Velocity & speed (decayed cleanly to 0 every rAF when stationary!)
      if (currentPad && activeStroke) {
        const instVelU = (currentPad.u - prevPad.u) / Math.max(0.004, dt);
        const instVelV = (currentPad.v - prevPad.v) / Math.max(0.004, dt);
        const vAlpha = expSmoothing(dt, 0.055);
        strokeVelU = lerp(strokeVelU, clamp(instVelU, -1.6, 1.6), vAlpha);
        strokeVelV = lerp(strokeVelV, clamp(instVelV, -1.6, 1.6), vAlpha);
        prevPad = { ...currentPad };
      } else {
        const decay = Math.exp(-dt / 0.075);
        strokeVelU *= decay;
        strokeVelV *= decay;
        if (currentPad) prevPad = { ...currentPad };
      }

      const instSpeed = isoLen(strokeVelU, strokeVelV);
      smoothedSpeed = lerp(smoothedSpeed, instSpeed, expSmoothing(dt, 0.06));
      if (!activeStroke && smoothedSpeed < 0.004) smoothedSpeed = 0;

      // Smooth hand kinematics
      let targetPressure = 0;
      let targetAltitude = 1;
      let targetGrip = 0;
      let targetOpacity = 0;
      let targetYaw = 0;

      if (m.kind === 'rest') {
        targetPressure = 0.88;
        targetAltitude = 0;
        targetGrip = 0;
        targetOpacity = 1;
        targetYaw = -0.05;
      } else if (m.kind === 'stroke-body') {
        targetPressure = m.sensedForce ?? (m.edgeSnapped ? 0.65 : 0.9);
        targetAltitude = m.edgeSnapped ? 0.08 : 0;
        targetGrip = 0;
        targetOpacity = 1;
        targetYaw = clamp(strokeVelU * 0.24 - (m.pad.u - spec.bodyCenterUV.u) * 0.28, -0.34, 0.34);
      } else if (m.kind === 'stroke-tail') {
        targetPressure = m.sensedForce ?? 0.86;
        targetAltitude = 0.04;
        targetGrip = 1;
        targetOpacity = 1;
        targetYaw = clamp(-0.22 + strokeVelV * 0.2, -0.45, 0.35);
      } else if (m.kind === 'tail-open') {
        targetPressure = 0.1;
        targetAltitude = 0.46;
        targetGrip = 0;
        targetOpacity = 1;
        targetYaw = -0.14;
      } else if (m.kind === 'withdraw') {
        const dur = reducedMotion ? 0.18 : 0.42;
        const frac = clamp(m.age / dur, 0, 1);
        targetPressure = 0;
        targetAltitude = lerp(m.startAltitude, 1, frac);
        targetGrip = 0;
        targetOpacity = 1 - frac * frac;
        targetYaw = -0.08;
      }

      handPressure = lerp(handPressure, targetPressure, expSmoothing(dt, 0.055));
      handAltitude = lerp(handAltitude, targetAltitude, expSmoothing(dt, 0.065));
      handGripBlend = lerp(handGripBlend, targetGrip, expSmoothing(dt, 0.075));
      handYaw = lerp(handYaw, targetYaw, expSmoothing(dt, 0.085));
      handOpacity = lerp(handOpacity, targetOpacity, expSmoothing(dt, 0.06));

      // 1. Update comfort
      comfort.update(dt, {
        activeStroke,
        pressure: handPressure,
        speed: smoothedSpeed,
        reducedMotion,
      });

      // 2. Update deformable body mesh (60x38 grid + integrated ear swivel + shell rigidity)
      mesh.update(dt, spec, proportions, {
        pad: currentPad,
        activeBodyContact,
        pressure: handPressure,
        velU: strokeVelU,
        velV: strokeVelV,
        breathPhase: comfort.breathPhase,
        breathDepth: comfort.breathDepth,
        comfort: comfort.comfort,
        earTwitchSide: comfort.earTwitchSide,
        earTwitchPulse: comfort.earTwitchPulse,
        reducedMotion,
      });

      // 3. Update 9-node spring-chain rear tail anchored to sampleMesh(socketUV)
      const socketPos =
        spec.secondary.topology === 'rear-tail'
          ? mesh.sampleMesh(spec.secondary.socketUV)
          : spec.homePad;
      tail.update(dt, spec, {
        socketPos,
        proportions,
        comfort: comfort.comfort,
        activeStroke: strokingTail,
        strokeTarget: m.kind === 'stroke-tail' ? m.target : null,
        strokeT: m.kind === 'stroke-tail' ? m.tailT : 0,
        reducedMotion,
      });

      // 4. Update Pikachu dynamic electric static charge & lightning arc pool
      const cheekPositions: [Vec2, Vec2] | null = spec.electric
        ? [
            mesh.sampleMesh(spec.electric.cheekAnchorsUV[0]),
            mesh.sampleMesh(spec.electric.cheekAnchorsUV[1]),
          ]
        : null;
      electric.update(dt, {
        spec,
        activeStroke,
        strokingTail,
        pressure: handPressure,
        speed: smoothedSpeed,
        pad: currentPad,
        tailNodes: tail.nodes,
        cheekPositions,
        reducedMotion,
      });

      // 5. Update bounded species comfort particles
      particles.update(
        dt,
        activeStroke,
        comfort.comfort,
        currentPad,
        reducedMotion
      );

      // 6. Update procedural Web Audio (foley + sub-purr + Pikachu electric static crackles!)
      sound.update(dt, {
        spec,
        activeStroke,
        strokingTail,
        pressure: handPressure,
        speed: smoothedSpeed,
        comfort: comfort.comfort,
        airflow: comfort.airflow,
        staticCharge: electric.staticCharge,
        trillTriggered: comfort.consumeTrill(),
        crackles: electric.drainCrackles(),
      });

      // 7. Render 10-layer scene
      const handPose: HandPoseState = {
        visible: m.kind !== 'away' && handOpacity > 0.01,
        pad: currentPad ?? spec.homePad,
        altitude: handAltitude,
        pressure: handPressure,
        gripBlend: handGripBlend,
        yaw: handYaw,
        opacity: handOpacity,
      };

      renderer.render(ctx, view, {
        spec,
        proportions,
        theme,
        time: simTime,
        comfort: comfort.comfort,
        mesh,
        tail,
        electric,
        particles,
        handPose,
        reducedMotion,
        sceneImage,
        handImages,
        speciesAssets,
      });

      // Monotonic DPR down-scaling if p90 frame time exceeds 28ms over >= 500ms of active stroking
      if (activeStroke && dprIndex < DPR_LADDER.length - 1) {
        frameTimes.push(rawDtMs);
        activePerfElapsed += dt;
        if (activePerfElapsed >= 0.5 && frameTimes.length >= 15) {
          const sorted = frameTimes.slice().sort((a, b) => a - b);
          const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
          frameTimes.length = 0;
          activePerfElapsed = 0;
          if (p90 > 28) {
            dprIndex = Math.min(DPR_LADDER.length - 1, dprIndex + 1);
            measureView(false);
          }
        }
      }
    }

    window.requestAnimationFrame(tick);
  };

  window.requestAnimationFrame(tick);
}

main();
