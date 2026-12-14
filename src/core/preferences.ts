import type { StorageLike } from './proportions';
import type { HandStyle, SceneId, UserPreferences } from './types';

export const PREFS_STORAGE_KEY = 'pet-the-pokemon.prefs.v1';

const VALID_SCENES: readonly SceneId[] = ['cushion', 'couch', 'grass'] as const;
const VALID_HAND_STYLES: readonly HandStyle[] = ['classic', 'feminine'] as const;

function parseOptionalSceneId(raw: string | null | undefined): SceneId | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if ((VALID_SCENES as readonly string[]).includes(normalized)) {
    return normalized as SceneId;
  }
  return null;
}

function parseOptionalHandStyle(raw: string | null | undefined): HandStyle | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if ((VALID_HAND_STYLES as readonly string[]).includes(normalized)) {
    return normalized as HandStyle;
  }
  return null;
}

export function parseSceneId(raw: string | null | undefined): SceneId {
  return parseOptionalSceneId(raw) ?? 'cushion';
}

export function parseHandStyle(raw: string | null | undefined): HandStyle {
  return parseOptionalHandStyle(raw) ?? 'classic';
}

export function loadPreferences(
  storage: StorageLike | null | undefined
): UserPreferences {
  if (!storage) {
    return { scene: 'cushion', handStyle: 'classic' };
  }
  try {
    const raw = storage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { scene: 'cushion', handStyle: 'classic' };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { scene: 'cushion', handStyle: 'classic' };
    }
    const obj = parsed as { scene?: unknown; handStyle?: unknown };
    return {
      scene: typeof obj.scene === 'string' ? parseSceneId(obj.scene) : 'cushion',
      handStyle:
        typeof obj.handStyle === 'string'
          ? parseHandStyle(obj.handStyle)
          : 'classic',
    };
  } catch {
    return { scene: 'cushion', handStyle: 'classic' };
  }
}

export function savePreferences(
  storage: StorageLike | null | undefined,
  prefs: UserPreferences
): void {
  if (!storage) return;
  try {
    storage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({ scene: prefs.scene, handStyle: prefs.handStyle })
    );
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

export function resolveInitialPreferences(
  search: string,
  storage: StorageLike | null | undefined
): UserPreferences {
  const stored = loadPreferences(storage);
  const params = new URLSearchParams(search);
  const queryScene = parseOptionalSceneId(params.get('scene'));
  const queryHand = parseOptionalHandStyle(params.get('hand'));
  return {
    scene: queryScene ?? stored.scene,
    handStyle: queryHand ?? stored.handStyle,
  };
}
