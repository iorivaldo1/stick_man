export interface AnimationCategoryDef {
  id: string;
  label: string;
  builtin: boolean;
}

export interface CustomCategoryEntry {
  id: string;
  label: string;
}

export interface AnimationCategoryStore {
  customCategories: CustomCategoryEntry[];
  overrides: Record<string, string>;
}

const STORAGE_KEY = 'cubebox_animation_categories_v1';

export const PRESET_ANIMATION_CATEGORIES: readonly AnimationCategoryDef[] = [
  { id: 'combat', label: '战斗', builtin: true },
  { id: 'dance', label: '舞蹈', builtin: true },
  { id: 'idle', label: '待机', builtin: true },
  { id: 'locomotion', label: '移动', builtin: true },
  { id: 'hit', label: '受击', builtin: true },
  { id: 'daily', label: '日常', builtin: true },
] as const;

const HIT_PATTERN =
  /hit|death|dying|uppercut|react|shoved|defeated|injured|breathless|stumbl|受击|倒地|死亡|受伤|击退/i;

const COMBAT_PATTERN =
  /punch|kick|boxing|sword|shield|rifle|pistol|bow|assassin|dodg|block|fist[\s_-]?fight|gun|shoot|firing|attack|combat|weapon|格斗|拳|踢|剑|枪|弓|战斗|攻击|格挡|闪避|刺杀/i;

const DANCE_PATTERN =
  /danc|hip[\s_-]?hop|bboy|uprock|capoeira|flair|shuffling|thriller|singing|drum|街舞|舞|唱|鼓/i;

const LOCOMOTION_PATTERN =
  /walk|run|jump|climb|swim|strafe|strafing|step|fall|turn|swing[\s_-]?to[\s_-]?land|sprint|dash|crawl|跑|走|跳|攀爬|游泳|翻滚|转身|下落|移动/i;

const IDLE_PATTERN =
  /idle|sitting(?![\s_-]*(?:clap|laugh))|kneel|cover|t[\s_-]?pos|float|nervously[\s_-]?look|待机|站立|坐|蹲|浮空|张望/i;

/**
 * Classifies an animation name into one of the 6 preset categories using
 * prioritized bilingual (EN + ZH) keyword rules.
 */
export function classifyAnimationByName(name: string): string {
  const text = (name || '').trim();
  if (!text) return 'daily';

  if (HIT_PATTERN.test(text)) return 'hit';
  if (COMBAT_PATTERN.test(text)) return 'combat';
  if (DANCE_PATTERN.test(text)) return 'dance';
  if (LOCOMOTION_PATTERN.test(text)) return 'locomotion';
  if (IDLE_PATTERN.test(text)) return 'idle';
  return 'daily';
}

export function getPresetCategoryLabel(categoryId: string): string {
  return (
    PRESET_ANIMATION_CATEGORIES.find((c) => c.id === categoryId)?.label ?? '日常'
  );
}

export function getAllCategories(
  store: AnimationCategoryStore
): AnimationCategoryDef[] {
  return [
    ...PRESET_ANIMATION_CATEGORIES,
    ...store.customCategories.map((c) => ({
      id: c.id,
      label: c.label,
      builtin: false,
    })),
  ];
}

export function getCategoryLabel(
  categoryId: string,
  categories: readonly AnimationCategoryDef[]
): string {
  return categories.find((c) => c.id === categoryId)?.label ?? '日常';
}

export function resolveAnimationCategoryId(
  animName: string,
  store: AnimationCategoryStore
): string {
  const override = store.overrides[animName];
  if (override) {
    const validIds = new Set([
      ...PRESET_ANIMATION_CATEGORIES.map((c) => c.id),
      ...store.customCategories.map((c) => c.id),
    ]);
    if (validIds.has(override)) {
      return override;
    }
  }
  return classifyAnimationByName(animName);
}

export function hasManualCategoryOverride(
  animName: string,
  store: AnimationCategoryStore
): boolean {
  const override = store.overrides[animName];
  if (!override) return false;
  const autoId = classifyAnimationByName(animName);
  return override !== autoId;
}

export function loadAnimationCategoryStore(): AnimationCategoryStore {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { customCategories: [], overrides: {} };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { customCategories: [], overrides: {} };
    const parsed = JSON.parse(raw) as Partial<AnimationCategoryStore>;
    const customCategories: CustomCategoryEntry[] = Array.isArray(parsed.customCategories)
      ? parsed.customCategories
          .filter(
            (item): item is CustomCategoryEntry =>
              Boolean(item) &&
              typeof item.id === 'string' &&
              item.id.startsWith('custom_') &&
              typeof item.label === 'string' &&
              item.label.trim().length > 0
          )
          .map((item) => ({ id: item.id, label: item.label.trim().slice(0, 16) }))
      : [];

    const validIds = new Set([
      ...PRESET_ANIMATION_CATEGORIES.map((c) => c.id),
      ...customCategories.map((c) => c.id),
    ]);

    const overrides: Record<string, string> = {};
    if (parsed.overrides && typeof parsed.overrides === 'object') {
      for (const [animName, catId] of Object.entries(parsed.overrides)) {
        if (typeof catId === 'string' && validIds.has(catId)) {
          overrides[animName] = catId;
        }
      }
    }

    return { customCategories, overrides };
  } catch {
    return { customCategories: [], overrides: {} };
  }
}

export function saveAnimationCategoryStore(store: AnimationCategoryStore): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function createCustomCategory(
  store: AnimationCategoryStore,
  rawLabel: string
): { store: AnimationCategoryStore; created?: AnimationCategoryDef; error?: string } {
  const label = rawLabel.trim();
  if (!label) {
    return { store, error: '请输入分类名称' };
  }
  if (label.length > 16) {
    return { store, error: '分类名称最多 16 个字符' };
  }

  const all = getAllCategories(store);
  if (all.some((c) => c.label.toLowerCase() === label.toLowerCase())) {
    return { store, error: `已存在名为「${label}」的分类` };
  }

  const id = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const nextStore: AnimationCategoryStore = {
    ...store,
    customCategories: [...store.customCategories, { id, label }],
  };
  return {
    store: nextStore,
    created: { id, label, builtin: false },
  };
}

export function deleteCustomCategory(
  store: AnimationCategoryStore,
  categoryId: string
): AnimationCategoryStore {
  const nextCustom = store.customCategories.filter((c) => c.id !== categoryId);
  const nextOverrides: Record<string, string> = {};
  for (const [animName, catId] of Object.entries(store.overrides)) {
    if (catId !== categoryId) {
      nextOverrides[animName] = catId;
    }
  }
  return {
    customCategories: nextCustom,
    overrides: nextOverrides,
  };
}

export function setAnimationCategoryOverride(
  store: AnimationCategoryStore,
  animName: string,
  categoryId: string | null
): AnimationCategoryStore {
  const nextOverrides = { ...store.overrides };
  const autoId = classifyAnimationByName(animName);

  if (!categoryId || categoryId === autoId) {
    delete nextOverrides[animName];
  } else {
    nextOverrides[animName] = categoryId;
  }

  return {
    ...store,
    overrides: nextOverrides,
  };
}
