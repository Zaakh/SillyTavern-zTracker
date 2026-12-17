import type { TrackerModuleSettings } from './config.js';

type SystemPromptPreset = {
  name: string;
  content: string;
};

type SystemPromptPresetManager = {
  getCompletionPresetByName(name?: string): SystemPromptPreset | undefined;
  getPresetList(): {
    presets: SystemPromptPreset[] | undefined;
    preset_names: Record<string, number> | string[];
  };
  getAllPresets?: () => string[];
};

type SillyTavernContextLike = {
  getPresetManager: (apiId?: string) => unknown;
  powerUserSettings?: {
    prefer_character_prompt?: boolean;
    sysprompt?: {
      name?: string;
    } | null;
  };
};

function getSystemPromptPresetManager(context: SillyTavernContextLike = SillyTavern.getContext()): SystemPromptPresetManager | null {
  return (context.getPresetManager?.('sysprompt') as SystemPromptPresetManager | undefined) ?? null;
}

export function listSystemPromptPresetNames(context: SillyTavernContextLike = SillyTavern.getContext()): string[] {
  const manager = getSystemPromptPresetManager(context);
  if (!manager) return [];

  const allPresets = manager.getAllPresets?.();
  if (Array.isArray(allPresets) && allPresets.length > 0) {
    return [...new Set(allPresets.filter((name): name is string => typeof name === 'string' && name.length > 0))];
  }

  const presetList = manager.getPresetList?.();
  if (!presetList) return [];

  const { preset_names: presetNames } = presetList;
  if (Array.isArray(presetNames)) {
    return [...new Set(presetNames.filter((name): name is string => typeof name === 'string' && name.length > 0))];
  }

  return [...new Set(Object.keys(presetNames ?? {}))];
}

let warnedPresetManagerUnavailable = false;

/**
 * Reads a SillyTavern system prompt preset's text exactly as stored (untrimmed), for the one-time
 * migration into the zTracker library. Returns `null` (and warns once) while the preset manager is not
 * ready, `undefined` when that preset does not exist.
 */
export function readSystemPromptPresetRaw(
  name: string,
  context: SillyTavernContextLike = SillyTavern.getContext(),
): string | undefined | null {
  const manager = getSystemPromptPresetManager(context);
  if (!manager || listSystemPromptPresetNames(context).length === 0) {
    if (!warnedPresetManagerUnavailable) {
      warnedPresetManagerUnavailable = true;
      console.warn('zTracker: SillyTavern system prompt presets are not available yet.');
    }
    return null;
  }
  return manager.getCompletionPresetByName(name.trim())?.content;
}

export function getCurrentGlobalSystemPromptName(
  context: SillyTavernContextLike = SillyTavern.getContext(),
): string | undefined {
  const currentName = context.powerUserSettings?.sysprompt?.name?.trim();
  return currentName || undefined;
}

export function resolveTrackerSystemPromptName(
  settings: Pick<TrackerModuleSettings, 'trackerSystemPromptMode'>,
  context: SillyTavernContextLike = SillyTavern.getContext(),
  profile?: { sysprompt?: string },
): string | undefined {
  // The library mode has no SillyTavern preset; its text is passed directly (see resolveLibrarySystemPrompt).
  if (settings.trackerSystemPromptMode === 'library') return undefined;

  // "From connection profile presets" selects only the profile's own system prompt; instruct,
  // context and sampler presets are resolved separately from the connection settings.
  if (settings.trackerSystemPromptMode === 'selected' && profile) {
    const profileName = profile.sysprompt?.trim();
    if (profileName) {
      return profileName;
    }
  }

  return getCurrentGlobalSystemPromptName(context);
}

export function insertSystemPromptMessage<T extends { role: string; content: string }>(messages: T[], content: string): T[] {
  const trimmedContent = content.trim();
  if (!trimmedContent) return [...messages];

  let insertAt = messages.length;
  for (let index = 0; index < messages.length; index += 1) {
    if (messages[index].role !== 'system') {
      insertAt = index;
      break;
    }
  }

  return [
    ...messages.slice(0, insertAt),
    { role: 'system', content: trimmedContent } as T,
    ...messages.slice(insertAt),
  ];
}

/**
 * Resolves the Module's selected library entry. Returns undefined outside `library` mode; throws
 * (pointing at zTracker settings) when nothing valid is selected, before any request is built.
 */
export function resolveLibrarySystemPrompt(
  settings: Pick<TrackerModuleSettings, 'trackerSystemPromptMode' | 'trackerSystemPromptKey' | 'systemPrompts'>,
): { key: string; name: string; content: string } | undefined {
  if (settings.trackerSystemPromptMode !== 'library') return undefined;
  const key = settings.trackerSystemPromptKey;
  const entry = key ? settings.systemPrompts?.[key] : undefined;
  if (!entry) {
    throw new Error('Please select a system prompt from the zTracker library in zTracker settings.');
  }
  if (!entry.content.trim()) {
    throw new Error(`System prompt "${entry.name}" is empty. Please edit it or select another one in zTracker settings.`);
  }
  return { key, name: entry.name, content: entry.content };
}
