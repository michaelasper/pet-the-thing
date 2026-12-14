# Pet the Pokémon — Design Specification

## 1. Goal & Scope

Recreate the serene, tactile, semi-realistic overhead petting experience of [pet-the-cat.pages.dev](https://pet-the-cat.pages.dev/) for Pokémon, starting with **Pikachu** as the default companion, hosted as a static site on **GitHub Pages**.

### Guiding Product Principles
- **Semi-realistic tactile look matching `pet-the-cat.pages.dev`**: Soft, living, furred/textured top-down creatures photographed/rendered in warm natural window sunlight (Detective-Pikachu-style velvety golden fur with visible fine hair strands, realistic shadows, and natural resting posture) lounging horizontally on a warm woven linen cushion, petted by a semi-realistic overhead human hand.
- **Calm, clutter-free zen framing**: Warm paper backdrop (`#fbf5ec` light, `#101722` moonlight dark), rounded `1517 / 935` stage canvas, floating top-right moon/sun switch, bottom toolbar of circular coat/texture swatches plus three subtle icon tools (Customization popover for Proportions, Scene, and Hand Style; Sound toggle; Fullscreen/Landscape toggle), and a minimal footer. No score counters, meters, or noisy HUD chrome.
- **Tactile physical & elemental responsiveness**:
  - Real-time `60×38` WebGL1 deformable body mesh (with Canvas 2D fallback) for fingertip depression, lateral skin/coat drag, directional fur-nap shading, breathing rhythm, and seamless ear-region vertex swiveling/flattening (no hard pasted-on ear seams!).
  - Articulated 9-node spring-chain rear tails mapped with matched semi-realistic tail textures (Pikachu's furry zig-zag lightning bolt, Eevee's fluffy brush tail, Charmander's flame-tipped tail, Squirtle's curled wave tail), plus interactive dorsal-bulb petal sway (Bulbasaur) and forehead-curl bounce (Jigglypuff).
  - **Dynamic electric effects on Pikachu**: Triboelectric `staticCharge` builds naturally when petting Pikachu's fur (and surges when stroking near the rosy cheeks or along the **lightning-bolt tail**), spawning animated branching electric arcs/filaments crackling along the tail edges, tiny spark arcs leaping toward nearby fingertips, cheek micro-crackles, and brief warm-golden/cyan moonlight flashes — paired with **dynamic procedural electrostatic crackle & snap sound effects** in Web Audio!
- **Self-contained static GitHub Pages build**: All semi-realistic `.webp` assets are pre-generated, alpha-matted with clean feathered fur edges, optimized, and bundled inside `public/assets/` (referenced via relative paths with Vite `base: './'`). Web Audio loads two bundled CC0 MP3 recordings on the first sound gesture. No third-party audio requests are needed.

---

## 2. Companion Roster (Kanto Party of 6)

Starting with **Pikachu** (`default`, leftmost swatch), the selector offers six tactilely distinct, semi-realistic top-down Pokémon:

| Order | ID | Name | Semi-Realistic Top-Down Look & Coat | Surface Material | Ear Regions | Secondary Feature Topology | Dynamic Elemental / Comfort Micro-Effect | Procedural Sound Profile |
|---|---|---|---|---|---|---|---|---|
| 1 (default) | `pikachu` | Pikachu | Velvety golden-yellow short fur with realistic hair grain, two warm brown dorsal stripes, subtle red cheek fur peeks, long black-tipped furred ears | `short-fur` | Dual weighted mesh ear regions (`EarRegions`) | `rear-tail` (`lightning-bolt`): semi-realistic furred zig-zag lightning tail (brown base, golden bolt) on spring chain | **Dynamic electric static arcs** crackling along tail & jumping to fingertips + cheek spark crackles + moonlight flash glow | Soft fur brush, static snaps, and a rising two-note chirp |
| 2 | `eevee` | Eevee | Rich cinnamon-brown plush fur, ultra-fluffy cream neck ruff, tall furred fox ears | `fluffy-fur` | Dual weighted mesh ear regions (`EarRegions`) | `rear-tail` (`fluffy-brush`): semi-realistic bushy cinnamon-to-cream tail strip | Soft drifting sunlit cream fluff motes | Airy ruff brush and a brief murr |
| 3 | `bulbasaur` | Bulbasaur | Semi-realistic matte dappled teal-mint reptile/amphibian skin, darker organic spots, realistic layered green garlic-like dorsal bulb | `leaf-skin` | Small weighted mesh ear nubs (`EarRegions`) | `dorsal-bulb` (`bulb-tuft`): stubby wiggle rump + interactive ruffling dorsal leaf-bulb overlay | Sunlit drifting golden leaf-pollen motes | Leaf crinkles and a low sigh |
| 4 | `charmander` | Charmander | Smooth warm tangerine matte-satin skin, subtle cream flank peek, rounded earless head | `smooth-warm` | `null` | `rear-tail` (`flame-tail`): semi-realistic tapered tail + live animated glowing flame tip & cushion bounce light | Rising warm embers + flickering flame glow in moonlight | Warm glide, brief tail crackles, and a chirp |
| 5 | `squirtle` | Squirtle | Soft sky-blue smooth head/limbs, realistic sculpted chestnut-brown hexagonal carapace with cream rim | `shell-smooth` | `null` | `rear-tail` (`wave-curl`): semi-realistic curled sky-blue wave tail that unfurls slightly under stroke | Faint iridescent water-sheen glints on shell | Hollow shell taps, satin glide, and a bubble chirp |
| 6 | `jigglypuff` | Jigglypuff | Cloud-soft pastel-pink velvety plush puffball with subtle top-down front peeks of teal eyes & stubby paws, large velvety cat-like ears | `bouncy-plush` | Dual weighted mesh ear regions (`EarRegions`) | `cranial-curl` (`forehead-curl`): bouncy plush forehead curl + extra-squishy rebound | Faint dreamy floating musical-note shimmer | Plush puffs and a two-note lullaby |

**Proportions Sliders (Size & Width/Chonk):**
- Discrete 11-stop percentage tables matching `pet-the-cat.pages.dev`:
  - Size stops: `[65, 72, 79, 86, 93, 100, 103, 106, 108, 111, 114]` (%) — default step `5` (`100%`).
  - Width/Chonk stops: `[80, 84, 88, 92, 96, 100, 108, 116, 124, 132, 140]` (%) — default step `5` (`100%`).
- On Pikachu, sliding Width toward `140%` smoothly morphs into a chubby classic Pikachu silhouette while preserving realistic fur continuity and deformed tail attachment.

---

## 3. Domain Model & State Machines

All stateful behavior and species variation is encoded in strict TypeScript types (`src/core/types.ts`) rather than scattered booleans or species-name conditionals.

### 3.1 Core Data Shapes

All normalized coordinates (`Vec2`) live in **RoomUV** (`u ∈ [0, 1]` along the `1517px` reference width, `v ∈ [0, 1]` along the `935px` reference height; `ROOM_ASPECT = 935 / 1517`). All scalar lengths and radii are defined in **isotropic `u`-units** (`1 / 1517` of room width); any Euclidean distance or circular offset converts `v` via `ROOM_ASPECT`:
`dist(a, b) = Math.hypot(a.u - b.u, (a.v - b.v) * ROOM_ASPECT)`.

```ts
export const ROOM_WIDTH = 1517;
export const ROOM_HEIGHT = 935;
export const ROOM_ASPECT = ROOM_HEIGHT / ROOM_WIDTH; // 0.616348...

export type PokemonId =
  | 'pikachu'
  | 'eevee'
  | 'bulbasaur'
  | 'charmander'
  | 'squirtle'
  | 'jigglypuff';

export type MaterialKind =
  | 'short-fur'
  | 'fluffy-fur'
  | 'leaf-skin'
  | 'smooth-warm'
  | 'shell-smooth'
  | 'bouncy-plush';

export type InputSource = 'mouse' | 'touch' | 'pen' | 'keyboard';

export interface Vec2 {
  u: number; // RoomUV X [0..1]
  v: number; // RoomUV Y [0..1]
}

export interface EarRegion {
  pivotUV: Vec2;       // Skull attachment pivot inside body texture UV
  tipUV: Vec2;         // Tip of ear in body texture UV
  radius: number;      // Isotropic influence width for smooth mesh weight falloff
  maxSwivelRad: number; // Max damped swivel rotation when hand approaches
}

export interface EarRegions {
  left: EarRegion;     // Upper ear in top-down view (head faces left)
  right: EarRegion;    // Lower ear in top-down view
}

export type RearTailVariant =
  | { kind: 'lightning-bolt'; electricAccent: string; coreColor: string }
  | { kind: 'fluffy-brush' }
  | { kind: 'flame-tail'; flameColors: [string, string, string]; glowColor: string }
  | { kind: 'wave-curl' };

export type SecondaryFeatureSpec =
  | {
      topology: 'rear-tail';
      socketUV: Vec2;       // Deep inside haunch so flexing ±25° never opens a V-notch seam
      length: number;       // Isotropic u-units
      radius: number;       // Isotropic u-units
      restCurve: ReadonlyArray<Vec2>; // Relative rest control points in isotropic u-units
      tailAsset: string;    // Relative path to matched semi-realistic tail .webp
      variant: RearTailVariant;
    }
  | {
      topology: 'dorsal-bulb';
      bulbAnchorUV: Vec2;   // Anchored on deformed dorsal torso
      bulbRadius: number;   // Isotropic u-units
      rumpSocketUV: Vec2;   // Small stubby wiggle rump rendered in Layer 3 under body
      petalColors: [string, string, string];
    }
  | {
      topology: 'cranial-curl';
      curlAnchorUV: Vec2;   // Anchored on deformed forehead
      curlRadius: number;   // Isotropic u-units
      color: string;
      shadeColor: string;
    };

export interface ElectricEffectSpec {
  cheekAnchorsUV: [Vec2, Vec2]; // Upper & lower rosy cheek hotspots
  tailChargeMultiplier: number; // Higher charge rate & arc density along Pikachu's lightning tail (~1.8x)
  arcColors: { core: string; innerGlow: string; outerGlow: string };
}

export interface PokemonSpec {
  id: PokemonId;
  name: string;
  material: MaterialKind;
  assets: {
    body: string;      // e.g. 'assets/pikachu-body.webp' (1024×630 transparent alpha-matted)
    swatch: string;    // e.g. 'assets/pikachu-swatch.webp' (128×128 circular coat crop)
  };
  bodyCenterUV: Vec2;  // Pivot for sizeScale & longitudinal widthScale(u)
  homePad: Vec2;       // Resting hand RoomUV position on back
  ears: EarRegions | null; // Integrated mesh-weighted ear regions (null for earless species)
  secondary: SecondaryFeatureSpec;
  electric?: ElectricEffectSpec; // Defined for Pikachu's dynamic electric arcs & static audio
  squishiness: number;           // Base compliance (0.85..1.45)
  shellRegion?: {                // Spatial rigidity mask for Squirtle's carapace
    centerUV: Vec2;
    rx: number;
    ry: number;
    localDentFactor: number;     // ~0.12 (minimal local finger dent; cohesive tilt/shift instead)
  };
  ruffRegion?: OvalRegion;       // Cream neck ruff in rest coordinates
  furNapStrength: number;        // 0 (smooth) .. 1 (fluffy)
  particleKind: 'sparks' | 'fluff' | 'pollen' | 'embers' | 'bubbles' | 'notes';
  audio: {
    purr: readonly [rate: number, lowpassHz: number];
    body: readonly [rate: number, lowpassHz: number];
    formantHz: number;          // Voice resonance and breath filter frequency
    voice: readonly [VoiceNote] | readonly [VoiceNote, VoiceNote];
  };
}
```

### 3.2 Interaction Session & Hand Pose State Machine (`src/core/interaction.ts`)

Separates **hand pose kinematics (`HandMode`)** from **cross-state session latches (`InteractionSession`)**:

```ts
export type HandMode =
  | { kind: 'rest'; pad: Vec2 }
  | { kind: 'stroke-body'; pad: Vec2; target: Vec2; rawPointer: Vec2; source: InputSource; sensedForce: number | null; edgeSnapped: boolean }
  | { kind: 'stroke-tail'; pad: Vec2; target: Vec2; tailT: number; source: InputSource; sensedForce: number | null; fromBody: boolean }
  | { kind: 'tail-open'; pad: Vec2; age: number }
  | { kind: 'withdraw'; origin: Vec2; pad: Vec2; startAltitude: number; retreatV: number; age: number }
  | { kind: 'away' };

export interface InteractionSession {
  mode: HandMode;
  activePointerId: number | null; // Locks non-mouse touch/pen ownership until pointerup/cancel/lostpointercapture
  heldKey: 'back' | 'tail' | null;
  keyElapsed: number;
  returningToBody: boolean;       // True after leaving rear tail leftward; requires u >= tailBaseX + 0.014 to re-grab
  passedTip: boolean;             // Persists across tail-open -> withdraw -> away until body re-entry or settled tail core contact (releaseAge > 0.18s)
  lastPointer: { clientX: number; clientY: number; pointerType: string } | null;
}
```

**Event Filtering & Transition Rules:**
1. **Scoped Input Guards (No Wedged `activePointerId`)**:
   - Check `e.target.closest('button')` **strictly** on `pointerdown`, `pointerenter`, and `pointermove` — **never** on `pointerup`, `pointercancel`, or `lostpointercapture` (so releasing a drag over `#retry` or outside `#stage` always clears `activePointerId`).
   - On non-mouse `pointerdown` (`e.button === 0`, `activePointerId === null`), store `activePointerId = e.pointerId` and call `try { stage.setPointerCapture(e.pointerId); } catch {}`.
   - Ignore `pointerdown` when `e.button !== 0` or `activePointerId !== null`.
   - On `pointerenter` / `pointermove`: ignore when `heldKey !== null`, when `activePointerId !== null && e.pointerId !== activePointerId`, or when `e.pointerType === 'touch' && activePointerId !== e.pointerId` (prevents unpressed touch-hover glitches).
   - Unconditionally clear `activePointerId` and end the active pointer stroke on matching `pointerup`, `pointercancel`, or `lostpointercapture`.
   - Gate `pointerleave` termination strictly on `heldKey === null && activePointerId === null && e.pointerType !== 'touch'` (so a captured touch/pen dragging briefly beyond `#stage` and returning is never killed mid-drag).
   - Ignore `keydown` when `e.repeat === true`, `e.target !== stage`, `heldKey !== null`, or `activePointerId !== null`.
2. **Initial / Species-Switch Reset**: Resets `InteractionSession` to `{ mode: { kind: 'rest', pad: spec.homePad }, activePointerId: null, heldKey: null, keyElapsed: 0, returningToBody: false, passedTip: false, lastPointer: null }`, `pressure = 0.88`, `altitude = 0`.
3. **Body Petting (`stroke-body`)**: Hit-tests `RoomUV` against the species' inverse-proportion silhouette alpha/distance mask (`192 × 118` computed directly from the loaded `.webp` alpha channel!), with tighter entry margin from `away` and wider forgiving snap margin while already petting.
4. **Body ↔ Rear-Tail Handoff (`secondary.topology === 'rear-tail'`)**:
   - Moving right of `tailBaseX + (returningToBody ? 0.014 : 0)` within tail pickup radius (and not blocked by `passedTip`) enters `stroke-tail`, morphing the hand smoothly into the cupped tail-grip pose and dragging the 9-node tail chain.
   - Moving left of `tailBaseX` releases the tail, sets `returningToBody = true`, clears `passedTip = false`, and returns to `stroke-body`.
   - `returningToBody` clears once the tail settles (`tail.amount < 0.002 && !tail.stroke`) or is legitimately re-grabbed past `+0.014`.
5. **Tail Tip Slip-Off**: Releases tail, sets `session.passedTip = true`, enters `tail-open` (`altitude -> 0.46`, `0.155s`), then `withdraw` -> `away`. `passedTip` suppresses margin tail pickup until body re-entry or direct settled tail core contact after `tail.releaseAge > 0.18s`.
6. **Non-Rear-Tail Species (`dorsal-bulb`, `cranial-curl`)**: Never enter `stroke-tail`. Body strokes pass over Bulbasaur's dorsal bulb (ruffling its petals) or Jigglypuff's forehead curl (bouncing it). Holding `T` runs a `2.68s` open-hand `stroke-body` sweep focused smoothly around `bulbAnchorUV` or `curlAnchorUV`.
7. **Monotonic Touch Lift (`pointerType === 'touch'`)**:
   - `touchLift = clamp(stageHeight * 0.145, 44, 96)` px.
   - Tapers **only** near the bottom edge (`y -> stageHeight`): `remaining = clamp((stageHeight - y) / (1.42 * touchLift))`, `lift = touchLift * (0.16 + 0.84 * smoothstep(remaining))`, strictly preserving `d(y - lift(y)) / dy > 0` across the entire vertical span.
8. **Keyboard**:
   - Hold `Space` or `Enter` on `#stage`: smooth sinusoidal `stroke-body` sweep across head/neck/back until `keyup` or `blur`.
   - Hold `T` on `#stage`: `2.68s` tail stroke (`stroke-tail` for rear-tailed species; open-hand `stroke-body` sweep over bulb/curl for Bulbasaur/Jigglypuff), then releases to `withdraw` while `heldKey` remains latched until `keyup`.

### 3.3 Comfort & Dynamic Triboelectric Static Charge (`src/physics/comfort.ts` & `src/physics/electric.ts`)

1. **`comfort ∈ [0, 1]`**:
   - Resets to `0` on init and species switch. Resting hand (`mode.kind === 'rest'`) contributes `0` drive.
   - Driven during active petting by isotropic stroke speed `speed = hypot(vx, vy * ROOM_ASPECT)` (decayed to `0` every `rAF` frame when stationary):
     - `speedFactor = clamp(speed / 0.28, 0, 1) * (1 - 0.35 * clamp((speed - 0.85) / 1.2, 0, 1))`
     - `targetComfort = clamp(pressure * speedFactor, 0, 1)`
   - Exponential smoothing: `tau_rise = 2.4s` rising, `tau_decay = 4.8s` decaying.
   - Thresholds: breathing deepens subtly up to `+18%`; idle contented tail swishes activate above `0.25`; happy ear micro-twitches & subtle comfort particles activate above `0.35` (particles only during active stroke); happy audio micro-trills eligible during motion above `0.55` comfort with a cooldown of 5 to 8 seconds.

2. **Pikachu Dynamic Electric Static (`staticCharge ∈ [0, 1]` + Live Electric Arc Pool)**:
   - Active whenever `spec.electric` is defined (Pikachu!). Resets to `0` on species switch.
   - **Triboelectric charge buildup**:
     - Petting Pikachu's golden fur generates charge proportional to `pressure * clamp(speed / 0.22, 0, 1)`.
     - Stroking Pikachu's **lightning-bolt tail** (`mode.kind === 'stroke-tail'`) or brushing near the tail base / rosy cheek anchors multiplies charge buildup by `1.8×`!
     - `staticCharge` rises rapidly with brisk strokes (`tau_rise = 0.9s`) and dissipates smoothly (`tau_decay = 2.6s`) when petting pauses.
   - **Dynamic Electric Arcs (`src/physics/electric.ts`)**:
     - Preallocated pool of `<= 10` active jagged electric arcs (each `6–9` midpoint-displaced vertices, `0.06–0.16s` lifetime, zero per-frame allocations) + `<= 20` fast micro-spark motes.
     - **Tail Arcs (Signature Effect!)**: While petting Pikachu's tail (or whenever `staticCharge > 0.18` during active petting), crisp jagged golden-white / pale-cyan lightning arcs crackle along the bent lightning-bolt tail spine & corners, occasionally jumping across the short air gap between the tail and the petting fingertips!
     - **Cheek Sparks**: Above `staticCharge > 0.28` or when petting near the head/cheeks, brief warm-golden static sparks crackle around Pikachu's upper/lower red cheeks.
     - **Moonlight Flash Illumination**: In dark/moonlight mode, active electric arcs cast a subtle, dynamic additive golden-cyan glow pool onto Pikachu's tail/fur and surrounding linen cushion!
     - Under `prefers-reduced-motion: reduce`, high-frequency flashing arcs are softened into gentle slow-pulsing warm electric aura glints along the tail and cheeks.

---

## 4. Semi-Realistic Asset Pipeline & Rendering Architecture

### 4.1 Semi-Realistic Asset Production Pipeline (Build-Time, Checked into `public/assets/`)

To achieve authentic `pet-the-cat.pages.dev` visual richness (real fur texture, natural lighting, convincing overhead anatomy) with zero runtime network/API dependencies:
1. **Asset Set (`public/assets/`, optimized `.webp`)**:
   - Background scenes (`1517×935` lossy WebP, lazy-loaded & cached): `room.webp` (Cushion — default sunlit woven linen), `couch.webp` (cozy corduroy couch with knit throw), `grass.webp` (sunlit meadow grass).
   - Hand styles (`512×680` transparent WebP, lazy-loaded & cached):
     - Classic: `hand-open.webp`, `hand-grip.webp` (neutral light-gray knit sleeve).
     - Dainty (`feminine`) uses `hand-feminine-open.webp` and `hand-feminine-grip.webp` with the cream cardigan cuff. Only Dainty loads `hand-feminine-manicures.webp`. Each row holds one companion's open and grip decals. `AssetStore` draws each decal over its hand with `source-atop` to preserve hand alpha. It caches both canvases per companion.
     - Run `uv run --with pillow python scripts/manicures.py` to rebuild the lossless sheet and `src/pokemon/manicures.json`. The manifest maps companion IDs to rows and places each 232×168 crop at (128, 36). The generator uses the original `hand-feminine-*-nails.webp` masks. Red plus green sets coverage after downsampling. Blue supplies the gloss. Run `uv run --with pillow python tests/test_manicures.py` to compare every decal against the original masks.
   - For each of the 6 Pokémon (`pikachu`, `eevee`, `bulbasaur`, `charmander`, `squirtle`, `jigglypuff`):
     - `<id>-body.webp` (`1024×630` transparent WebP ~70–110KB): Top-down overhead semi-realistic Detective-Pokémon-style creature lying peacefully horizontally facing left (head left, torso center, haunches right, with `>= 22%` transparent top/bottom margin so `widthScale = 1.40` never clips). Ears are seamlessly part of the furred body image (deformed via `EarRegions` vertex weights!).
     - `<id>-tail.webp` (for `pikachu`, `eevee`, `charmander`, `squirtle`; transparent WebP ~25–45KB): Matched semi-realistic top-down tail texture (Pikachu's furred brown-base golden zig-zag lightning bolt, Eevee's fluffy cinnamon-cream brush, Charmander's smooth tapered orange tail, Squirtle's curled blue wave tail) mapped cleanly onto the 9-node spring chain!
     - `<id>-swatch.webp` (`128×128` WebP ~4–6KB): Tight tactile crop of each Pokémon's fur/coat texture for the circular toolbar buttons (loads instantaneously on boot without waiting for other species' full body textures!).
2. **Alpha Matting & Verification**:
   - Every generated creature, tail, and hand image is generated on a clean uniform background, alpha-matted via automated background segmentation + color-spill decontamination + soft feathered fur edge alpha extraction, visually inspected via screenshot/image read, and verified for clean alignment (`headCenter`, `bodyCenterUV`, `ears`, `socketUV`) before committing!
   - **Resilient Runtime Loading**: On initial boot, only `room.webp`, `hand-open.webp`, `hand-grip.webp`, the 6 tiny `<id>-swatch.webp` thumbnails, and the initial species (`pikachu-body.webp` + `pikachu-tail.webp`) are fetched; other species load lazily on click with request-ticket cancellation (matching `pet-the-cat.pages.dev`) and an accessible `#retry` reload button if offline/network error occurs.

### 4.2 Explicit 3-Space Coordinate Pipeline & Mobile Rotation

Every layout change (`ResizeObserver`) computes `StageView` across three spaces:
1. **CSS Viewport / Pointer Space (`clientX, clientY`) → Stage Logical Space (`sx, sy`)**:
   - `isCssRotated = viewer.classList.contains('landscape') && window.matchMedia('(orientation: portrait)').matches`.
   - If `isCssRotated`: `width = rect.height`, `height = rect.width`, `sx = clientY - rect.top`, `sy = rect.right - clientX`.
   - Else: `width = rect.width`, `height = rect.height`, `sx = clientX - rect.left`, `sy = clientY - rect.top`.
   - Touch lift applies in Stage Logical Space after rotation.
2. **Stage Logical Space (`sx, sy`) ↔ RoomUV (`u, v` in `1517:935`)**:
   - Uses the exact reference `framedHeight` cover formula so `--top-crop` genuinely crops extra top cushion in `2:1` mobile landscape:
     - `framedHeight = height / (1 - topCrop)` (`topCrop = 0` normally, `0.1` in `2:1` mobile landscape)
     - `scale = Math.max(width / ROOM_WIDTH, framedHeight / ROOM_HEIGHT)`
     - `roomW = ROOM_WIDTH * scale`, `roomH = ROOM_HEIGHT * scale`
     - `roomX = (width - roomW) * 0.5`
     - `roomY = (framedHeight - roomH) * 0.5 - (framedHeight - height)`
   - `u = (sx - roomX) / roomW`, `v = (sy - roomY) / roomH`.
3. **RoomUV ↔ Species Texture / Mesh Space**:
   - Body textures (`1024 × 630`) map `1:1` to `RoomUV [0..1] × [0..1]`.
   - `applyProportions(uv, spec, sizeScale, widthScale)` scales around `spec.bodyCenterUV` with a longitudinal girth envelope peaking across the torso (`1.0`) and tapering gently at head (`0.42`) and rump (`0.55`).
   - Exact closed-form `invertProportions` maps pointer `RoomUV` into rest texture space for hit-testing against a `192 × 118` alpha silhouette & edge-distance mask derived directly from the loaded `<id>-body.webp` pixels!

**Monotonic DPR Scaling:**
- Initial DPR: `Math.min(window.devicePixelRatio || 1, 2)`.
- Rolling frame-time check over `>= 500ms` of active stroking: if p90 exceeds `28ms`, steps DPR down monotonically (`2 -> 1.5 -> 1.25 -> 1.0`), resetting only on viewport resize `> 15%`.

### 4.3 Explicit 10-Layer Painter's Z-Order Stack (`src/render/stageRenderer.ts`)

1. **Sunlit Woven Linen Cushion (`room.webp`)**: Always drawn onto `#scene` (required so dark-mode moonlight `multiply` operates over the real cushion).
2. **Soft Multi-Pass Companion Cast Shadow**: Downsampled (`1/4` and `1/8`) offscreen shadow buffer of the deformed body + rear tail, tinted `#382316`, composited with 4-tap bilinear offset draws (zero `ctx.filter` for full iOS Safari compatibility).
  - **Under-Body Rear Tail & Bulbasaur Wiggle Rump**: Evaluates `socketUV` / `rumpSocketUV` via `sampleMesh(uv)` (scaling `restCurve`, `length`, `radius`, and rump radius by `sizeScale`) so under-body tails and Bulbasaur's stubby wiggle rump stay locked seamlessly to the deformed haunches across all size/width slider stops. Each `<id>-tail.webp` is authored horizontally along a smooth root-to-tip macro centerline (`u_tex: 0 -> 1`, with Pikachu's zig-zag steps and Squirtle's wave curl contained inside the ribbon height around `v_tex = 0.5`) and mapped onto a low-curvature macro spine (`curvature * stripHalfHeight < 1`) to avoid bow-tie foldover. For Charmander, also lays down the warm cushion bounce glow beneath its tail tip.
4. **Deformable Body Mesh (`WebGLMeshRenderer` / `Canvas2DMeshRenderer`)**: Renders the `60 × 38` deformed semi-realistic body + seamlessly integrated ear regions with pressure compression, lateral coat drag, ear swivel/flatten, breathing, and fur-nap shading.
5. **Over-Body Articulated Overlays**:
   - Bulbasaur's ruffling dorsal leaf petals (`topology === 'dorsal-bulb'`) anchored to `sampleMesh(bulbAnchorUV)` & scaled by `sizeScale`.
   - Jigglypuff's bouncy plush forehead curl (`topology === 'cranial-curl'`) anchored to `sampleMesh(curlAnchorUV)` & scaled by `sizeScale`.
6. **Hand Cast & Contact Shadows**: Downsampled offscreen shadow of the posed hand scaled & diffused by `altitude` (zero `ctx.filter`).
7. **Semi-Realistic Overhead Hand (`HandRenderer`)**: Renders the deformed/articulated semi-realistic hand (`hand-open.webp` / `hand-grip.webp`) onto an opaque offscreen hand buffer with dynamic wrist yaw, gentle finger flex/tuck, smooth opaque morph (`gripBlend`) avoiding ghost transparency, and dynamic bottom-edge `sleeveDrop` extending past `stageHeight + 24px` so high reach never exposes a severed cuff.
8. **Coat-Contact Fingertip Fur Fringe**: Samples soft feathered micro-tufts from the underlying furred coat along the fingertips during firm contact (`pressure > 0.12`, `altitude < 0.25`) on `short-fur`, `fluffy-fur`, and `leaf-skin` species so fingers feel genuinely nestled into Pikachu's golden fur!
9. **Moonlight Atmosphere Pass (`theme === 'dark'`)**: `320 × 197` cool blue-indigo window-light + diagonal blinds field composited with `multiply` over `(roomX, roomY, roomW, roomH)` + subtle `#060a13` `screen` lift.
10. **Post-Moonlight Emissive Highlights, Electric Arcs & Comfort Particles**:
    - **Pikachu Dynamic Electric Arcs**: Animated jagged lightning filaments crackling along the tail & jumping softly toward nearby fingertips + rosy cheek electric sparks (evaluated at `sampleMesh(cheekAnchorsUV[0..1])` so cheek hotspots track size/width sliders accurately!) + subtle additive moonlight glow flash!
    - **Charmander Live Tail Flame**: Multi-layered flickering teardrop flame core + warm additive night glow on its tail tip!
    - **Species Comfort Particles**: Bounded preallocated pool (`<= 20` particles) emitting softly during active petting above `comfort > 0.35`.

### 4.4 Deformable Mesh & Dual Renderer (`src/physics/bodyMesh.ts`, `src/render/meshRenderer.ts`)

- **Grid**: `60 × 38` vertices across `RoomUV [0..1] × [0..1]`.
- **Vertex Deformation**:
  - `sizeScale` + longitudinal `widthScale(u)` + breathing expansion + Gaussian fingertip dimple & directional coat slide.
  - **Seamless Ear-Region Swivel**: Vertices inside `spec.ears.left` / `spec.ears.right` weight envelopes smoothly rotate and flatten slightly around `pivotUV` via damped springs when the hand approaches or when happy micro-twitches fire — matching `pet-the-cat.pages.dev`'s continuous furred ears!
  - **Squirtle Carapace Rigidity**: Vertices inside `spec.shellRegion` attenuate local fingertip denting (`localDentFactor = 0.12`) and apply subtle cohesive tilt/shift instead.
  - **Fur-Nap Shading**: Per-vertex `shade ∈ [-0.14..+0.14]` driven by directional stroke alignment weighted by `spec.furNapStrength` + contact dimple shadow.
- **WebGL1 Primary + Canvas 2D Fallback**:
  - WebGL1 uses `UNPACK_PREMULTIPLY_ALPHA_WEBGL = true`, `gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)`, fragment clamping `rgb = clamp(tex.rgb + shade * tex.a, 0.0, tex.a)`, and keeps GPU `WebGLTexture` handles separate from CPU `HTMLImageElement`/`ImageBitmap` caches for clean `webglcontextlost` / `webglcontextrestored` recovery.
  - Canvas 2D fallback pre-culls zero-alpha quads, pads (`0.5px`) only opaque interior triangles (no double-alpha dark ticks on soft fur edges), skips re-rasterization when max vertex delta `< 0.15px`, and adds a soft radial dimple shade overlay.

---

## 5. Contact sounds and purring

Sound starts muted. On the first sound gesture, `SoundEngine` resumes the browser context and decodes two local MP3s in parallel. Both recordings come from Freesound via [Pet the Cat](https://pet-the-cat.pages.dev/) under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

| File in `public/assets/` | Source | Centered loop span |
|---|---|---|
| `purr-base.mp3` | `Cat-purr.wav` by [clareboots](https://freesound.org/people/clareboots/sounds/553962/) | 11.770291666666667 s |
| `fur-base.mp3` | `Cat-Petting-02` by [Kim_Kimovna](https://freesound.org/people/Kim_Kimovna/sounds/563746/), [Christian.Combrinck](https://freesound.org/people/Christian.Combrinck/sounds/764963/), and [Sadiquecat](https://freesound.org/people/Sadiquecat/sounds/695629/) | 2.32 s |

If a fetch or decode fails, only that layer uses filtered noise. Both loops run through `StrokeSynth` with independent gains. Muting or hiding the tab releases both layers and fades the master gain to zero in 200 ms. After suspension or an iOS `interrupted` event, the engine retries on `pointerdown`, `pointerup`, `click`, or `keydown` until the context runs again.

### Contact and motion

At `rest`, the hand on the body brings up the purr at gain `0.085`. During `stroke-body` and `stroke-tail`, gain rises with pressure and comfort. In both cases, `0.88 + 0.14 * airflow` follows the breathing cycle. A still hand keeps the purr but stops the brush. `tail-open`, `withdraw`, and `away` fade the purr with a 0.45 s time constant and set it to exactly zero after 3.6 s.

Each species sets the playback rate and low-pass cutoff of the purr. A second 520 Hz low-pass filter softens the upper harmonics. The brush uses the fur recording above `0.012` stroke speed. Its playback rate increases with speed. Pressure and speed control its gain. `resolveSurfaceZone` selects the material under the hand, with tail contact taking priority.

| Pokémon | Purr | Rate | Cutoff | Brush and accents |
|---|---|---:|---:|---|
| Pikachu | Light mouse purr | 1.22 | 560 Hz | Short fur. Electric arcs add filtered static with a 2 to 6 ms attack. Cheeks and tail get pairs or triplets. |
| Eevee | Deep fox purr | 1.03 | 480 Hz | The neck ruff and tail use a slower, softer brush than the back. |
| Bulbasaur | Slow frog rumble | 0.72 | 310 Hz | The bulb adds leaf rustles with a 45 to 95 ms rise over a brighter brush than the skin. |
| Charmander | Low dragon rumble | 0.85 | 390 Hz | The flame adds short ember pops and a low flutter to the skin glide. |
| Squirtle | Rounded turtle murmur | 0.92 | 350 Hz | The shell emphasizes 1.8 kHz. Crossing a plate seam adds damped 260 and 540 Hz tones. The head, limbs, and tail use smooth skin. |
| Jigglypuff | Light lullaby sigh | 1.14 | 430 Hz | The body and curl share a slow plush rub. |

Only motion above `0.02` can start accents or calls. `ComfortModel` queues a call above `0.55` comfort with a 5 to 8 second cooldown. Each call follows one or two `VoiceNote` contours with a filtered breath. Only calls and shell taps use oscillators. Each one-shot has a stop time and disconnects on `ended`.

### Acoustic verification

Run `npm run dev` and open `/scripts/measure-audio.html` in Chrome. The page uses the production decoder and rejects fallback buffers. Five seeded `OfflineAudioContext` trials at 48 kHz check the rest level, release, clipping, and the active mix. Motion checks substitute a silent purr buffer to distinguish brush noise from the low purr. They compare fur and tail, head and shell, a single plate and seam crossings, and skin and bulb. The page prints JSON and sets `document.body.dataset.done` to `passed` or `failed`.

---

## 6. UI, Accessibility, Reduced Motion & Persistence

- **Head Bootstrap (`index.html`)**:
  - Inline `<link rel="icon" href="data:image/svg+xml,...">` (Pikachu silhouette favicon; zero `/favicon.ico` 404).
  - No HTML `<base>` tag (keeps inline `<svg><use href="#id">` working cleanly across query strings).
  - `<meta name="theme-color" content="#fbf5ec">` declared **before** the inline anti-FOUC theme `<script>`.
  - Anti-FOUC script wraps `localStorage.getItem('pet-the-pokemon-theme')` in `try/catch`, reads `?theme=light|dark`, and sets `dataset.theme` + `theme-color` before first paint.
- **URL & `localStorage` Sync**:
  - `?pokemon=<id>` normalized and validated against the 6 `PokemonId`s, defaulting to `'pikachu'`.
  - `?scene=cushion|couch|grass` and `?hand=classic|feminine` normalized at the boundary, persisted under `pet-the-pokemon.prefs.v1` inside `try/catch`, and synced via `history.replaceState` on user changes.
  - User theme/species changes persist to `localStorage` and sync existing URL query params via `try { history.replaceState(null, '', url); } catch {}`.
  - Proportions persist as percentage schema `{ size: number, width: number }` under `pet-the-pokemon.proportions.v1` inside `try/catch`, restored via `closestStep`.
- **Accessibility & Reduced Motion**:
  - `#stage`: `tabindex="0"`, `role="group"`, `aria-keyshortcuts="Space Enter T"`, dynamic `aria-label="Pet <Name>"`, `aria-describedby="gesture"`.
  - Range sliders update `aria-valuetext="${percent}%"` on init/input and set `touch-action: none`.
  - Live region `#notice` (`role="status" aria-live="polite"`).
  - `prefers-reduced-motion: reduce`: keeps 1:1 direct petting deformation, shortens withdraw to `0.18s`, attenuates idle animations to `0.45×`, softens flashing electric arcs to gentle slow-pulsing tail/cheek glints, and suppresses drifting particles.

---

## 7. Project Structure & GitHub Pages Deployment

```
pet-the-thing/
├── .gitignore
├── .github/workflows/pages.yml
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
├── DESIGN.md
├── public/
│   └── assets/
│       ├── purr-base.mp3 / fur-base.mp3
│       ├── room.webp / couch.webp / grass.webp
│       ├── hand-open.webp / hand-grip.webp
│       ├── hand-feminine-open.webp / hand-feminine-grip.webp
│       ├── hand-feminine-open-nails.webp / hand-feminine-grip-nails.webp
│       ├── hand-feminine-manicures.webp
│       ├── pikachu-body.webp / pikachu-tail.webp / pikachu-swatch.webp
│       ├── eevee-body.webp / eevee-tail.webp / eevee-swatch.webp
│       ├── bulbasaur-body.webp / bulbasaur-swatch.webp
│       ├── charmander-body.webp / charmander-tail.webp / charmander-swatch.webp
│       ├── squirtle-body.webp / squirtle-tail.webp / squirtle-swatch.webp
│       └── jigglypuff-body.webp / jigglypuff-swatch.webp
├── scripts/
│   ├── measure-audio.html           # OfflineAudioContext checks
│   ├── manicures.py                 # Dainty nail sheet and crop manifest
│   └── matte_assets.py              # Reproducible alpha-matting, nail masks & WebP optimization
├── src/
│   ├── main.ts
│   ├── styles.css
│   ├── core/ (math.ts, types.ts, interaction.ts, proportions.ts, preferences.ts)
│   ├── pokemon/ (registry.ts, assets.ts, particles.ts)
│   ├── physics/ (bodyMesh.ts, tailPhysics.ts, comfort.ts, electric.ts)
│   ├── render/ (meshRenderer.ts, tailRenderer.ts, handRenderer.ts, electricRenderer.ts, moonlight.ts, stageRenderer.ts)
│   └── audio/ (soundEngine.ts, strokeSynth.ts, surfaceZone.ts, texture.ts)
└── tests/
    ├── interaction.test.ts
    ├── physics.test.ts
    ├── registry.test.ts
    ├── render-audio.test.ts
    ├── surface-zone.test.ts
    └── switch-assets.test.ts
```

### GitHub Pages Deployment Configuration
1. `vite.config.ts`: `base: './'` so all built scripts, styles, and assets in `assets/` resolve identically at `/` and `/pet-the-thing/`.
2. `.github/workflows/pages.yml`:
   - `permissions: { contents: read, pages: write, id-token: write }`, `concurrency: { group: 'pages', cancel-in-progress: false }`.
   - `build`: Node 22, `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `actions/configure-pages@v5`, `actions/upload-pages-artifact@v3` (`path: dist`).
   - `deploy`: `needs: build`, `environment: { name: github-pages, url: ${{ steps.deployment.outputs.page_url }} }`, `actions/deploy-pages@v4` (`id: deployment`).
3. Create public repo `michaelasper/pet-the-thing`, push `main`, enable Pages (`build_type: workflow`), verify workflow success, and confirm live `https://michaelasper.github.io/pet-the-thing/` returns HTTP 200 and renders cleanly in headless Chrome.

---

## 8. Throughput Checkpoint

- **Blocking first steps**: Obtain Carbon approval (`OK`) on this revised semi-realistic + electric-static `DESIGN.md`; generate, alpha-matte, and visually inspect the semi-realistic `.webp` assets (`pikachu` + roster + cushion + hands) before wiring rendering coordinates.
- **Independent workstreams**: Pure domain/physics/electric/audio modules (`src/core/`, `src/physics/`, `src/audio/`) are cleanly decoupled from WebGL/Canvas rendering (`src/render/`, `src/pokemon/`) and DOM wiring (`src/main.ts`), enabling thorough unit tests and ordered verifiable commits.
- **Shared mutable state**: Single git working tree (`main` branch); writes serialize through one `poteto-agent` implementation owner, with read-only Carbon reviews strictly at the design and implementation gates.
- **Smallest safe decomposition**: Generate & verify semi-realistic assets → one cohesive `poteto-agent` implementation pass in small verifiable commits → headless Chrome visual + interactive verification → Carbon implementation review + fixes until approved → GitHub publish & live Pages verification.

---

## 9. Verification & Acceptance Criteria

1. `npm run typecheck` (`tsc --noEmit`) exits 0.
2. `npm test` (`vitest run`) passes all unit tests covering: `InteractionSession` latches (`activePointerId` capture/release, `returningToBody`, `passedTip`, `heldKey`, scoped `<button>` filter), monotonic touch lift, `isCssRotated` + `framedHeight` `--top-crop` math, `BodyMesh` NaN-safety + ear-region swivel + Squirtle shell rigidity, `TailPhysics` drag/slip-off, `comfort` & `electric` triboelectric charge/arc bounds, `Proportions` clamping/persistence, and 6-Pokémon registry invariants.
3. `npm run build` produces a clean self-contained `dist/` bundle with the WebP and MP3 files in `dist/assets/` and relative paths verified.
4. **Headless Chrome real-browser verification** against served `dist/`:
   - Zero console errors, zero uncaught page errors, zero 404s.
   - Visual screenshot inspection of: semi-realistic furred Pikachu (light & moonlight dark), active Pikachu petting with mesh deformation + ear swivel + **dynamic electric arcs crackling along the lightning tail & cheeks**, chubby Pikachu (`width = 140%`), all 5 other semi-realistic Pokémon, and mobile portrait viewport (`390×844`).
   - Interactive checks: pointer petting, tail drag & slip-off, keyboard `Space` / `T` / `Escape`, proportions popover & `aria-valuetext`, theme switch persistence, sound toggle `aria-checked`.
5. **Carbon approval** (`OK`) at both Design and Implementation gates.
6. **Live GitHub Pages verification**: `https://michaelasper.github.io/pet-the-thing/` returns HTTP 200 and renders cleanly in headless Chrome.
