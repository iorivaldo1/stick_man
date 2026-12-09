export interface ComboStep {
  id: string;
  animationName: string;
}

export interface ComboPreset {
  id: string;
  name: string;
  steps: ComboStep[];
  loop: boolean;
  updatedAt: number;
}

export interface ActiveComboState {
  name: string;
  steps: ComboStep[];
  loop: boolean;
}

const STORAGE_KEY = 'cubebox-animation-combos-v1';

export function createStepId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `step_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function loadComboPresets(): ComboPreset[] {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is ComboPreset =>
          Boolean(item) &&
          typeof item.id === 'string' &&
          typeof item.name === 'string' &&
          Array.isArray(item.steps) &&
          item.steps.length > 0
      )
      .map((item) => ({
        id: item.id,
        name: item.name,
        loop: item.loop !== false,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
        steps: item.steps
          .filter(
            (s): s is ComboStep =>
              Boolean(s) && typeof s.animationName === 'string' && s.animationName.trim().length > 0
          )
          .map((s) => ({
            id: typeof s.id === 'string' && s.id ? s.id : createStepId(),
            animationName: s.animationName,
          })),
      }))
      .filter((item) => item.steps.length > 0)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export function saveComboPresets(presets: ComboPreset[]): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function upsertComboPreset(
  presets: ComboPreset[],
  incoming: Omit<ComboPreset, 'id' | 'updatedAt'> & { id?: string }
): ComboPreset[] {
  const trimmedName = incoming.name.trim() || '未命名组合';
  const now = Date.now();
  const existingIdx = presets.findIndex(
    (p) => (incoming.id && p.id === incoming.id) || p.name === trimmedName
  );

  const nextPreset: ComboPreset = {
    id: existingIdx >= 0 ? presets[existingIdx].id : createStepId(),
    name: trimmedName,
    steps: incoming.steps.map((s) => ({ ...s })),
    loop: incoming.loop,
    updatedAt: now,
  };

  const next =
    existingIdx >= 0
      ? presets.map((p, i) => (i === existingIdx ? nextPreset : p))
      : [nextPreset, ...presets];

  next.sort((a, b) => b.updatedAt - a.updatedAt);
  saveComboPresets(next);
  return next;
}

export function deleteComboPreset(presets: ComboPreset[], id: string): ComboPreset[] {
  const next = presets.filter((p) => p.id !== id);
  saveComboPresets(next);
  return next;
}
