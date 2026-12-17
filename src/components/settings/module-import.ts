/**
 * Pure Module-import parsing/construction logic used by the Settings drawer's Import button.
 * Extracted from Settings.tsx (which pulls in heavy host-coupled React/SillyTavern dependencies)
 * so this logic can be exercised directly in Jest, including regression tests for the shipped
 * Module templates under templates/modules/ (see src/__tests__/premade-module-templates.test.ts).
 */
import { AutoModeOptions } from 'sillytavern-utils-lib/types/translate';
import {
  EmbedSnapshotRegexTransformPreset,
  SystemPromptEntry,
  TrackerModule,
  canonicalPresetJson,
  createDefaultEmbedSnapshotTransformPresets,
  createDefaultTrackerModule,
  createTrackerModuleId,
  mergeSystemPrompt,
  mergeTransformPresets,
  normalizeTrackerModuleIncludeList,
  normalizeWorldInfoAllowlist,
} from '../../config.js';

export type ImportedTrackerModule = Partial<Omit<TrackerModule, 'auto' | 'schema' | 'prompts' | 'systemPrompt' | 'connection' | 'generation' | 'injection'>>
  & Pick<TrackerModule, 'name'>
  & {
    auto?: Partial<TrackerModule['auto']>;
    schema?: Partial<TrackerModule['schema']>;
    prompts?: Partial<TrackerModule['prompts']>;
    /** May carry the legacy `saved` shape (SillyTavern preset name plus optional text) from older exports. */
    systemPrompt?: { mode?: string; promptKey?: string; savedName?: string; content?: string };
    connection?: Partial<TrackerModule['connection']>;
    generation?: Partial<TrackerModule['generation']>;
    injection?: Partial<TrackerModule['injection']>;
    /** Definition of the selected transform preset, embedded by export when it is not a pristine built-in. */
    transformPresetDefinition?: EmbedSnapshotRegexTransformPreset;
    /** Name and text of the selected system prompt library entry, embedded by export for library Modules. */
    systemPromptDefinition?: SystemPromptEntry;
  };


/**
 * Returns the Module as exported: self-contained, so the selected transform preset's definition is
 * embedded unless it is a built-in still identical to the shipped one (the key alone is enough then),
 * and a library system prompt is embedded by name and text (its local key means nothing elsewhere).
 */
export function buildExportedTrackerModule(
  module: TrackerModule,
  globalPresets: Record<string, EmbedSnapshotRegexTransformPreset>,
  systemPrompts: Record<string, SystemPromptEntry> = {},
): ImportedTrackerModule {
  const selected = globalPresets[module.injection.transformPreset];
  const shipped = createDefaultEmbedSnapshotTransformPresets()[module.injection.transformPreset];
  const needsDefinition = selected && !(shipped && canonicalPresetJson(shipped) === canonicalPresetJson(selected));
  const entry = module.systemPrompt.mode === 'library' ? systemPrompts[module.systemPrompt.promptKey] : undefined;
  return {
    ...module,
    systemPrompt: { ...module.systemPrompt, promptKey: '' },
    ...(needsDefinition ? { transformPresetDefinition: structuredClone(selected) } : {}),
    ...(entry ? { systemPromptDefinition: { name: entry.name, content: entry.content } } : {}),
  };
}

/**
 * Resolves an imported Module's system prompt into the library. Reads, in order: the embedded
 * `systemPromptDefinition`; the legacy `saved` shape (its text, else the local host preset by name);
 * otherwise nothing, leaving the key empty. A foreign `promptKey` is never trusted, and the inert
 * `savedName`/`content` fields never reach the stored Module.
 */
function importSystemPrompt(
  imported: ImportedTrackerModule,
  library: Record<string, SystemPromptEntry>,
  readHostPreset: (name: string) => string | undefined | null,
  fallbackMode: TrackerModule['systemPrompt']['mode'],
): TrackerModule['systemPrompt'] {
  const stored = imported.systemPrompt ?? {};
  const definition = imported.systemPromptDefinition;
  let entry: SystemPromptEntry | undefined;
  if (typeof definition?.name === 'string' && typeof definition.content === 'string' && definition.content.trim()) {
    entry = { name: definition.name, content: definition.content };
  } else if (stored.mode === 'saved') {
    const savedName = (stored.savedName ?? '').trim();
    const text = stored.content?.trim() ? stored.content : savedName ? readHostPreset(savedName) : undefined;
    if (text?.trim()) entry = { name: savedName || imported.name, content: text };
  }
  // Only an explicit library/saved source (or an embedded definition) imports as library mode; a file
  // without a system prompt block keeps the default source instead of one that cannot generate.
  const mode = stored.mode === 'profile' || stored.mode === 'selected'
    ? stored.mode
    : stored.mode === 'library' || stored.mode === 'saved' || entry ? 'library' : fallbackMode;
  return {
    mode,
    promptKey: mode === 'library' && entry ? mergeSystemPrompt(library, entry) : '',
    savedName: '',
    content: '',
  };
}

/**
 * Normalizes an imported Module's `auto` settings into the current `{ enabled, direction }`
 * shape. A Module exported before that split shipped carries the legacy `{ enabled, mode }`
 * shape instead; without this translation, spreading it directly over the default `auto` would
 * silently discard the exported trigger direction (replacing it with the default) while leaving
 * a stray `mode` field on the Module.
 */
function normalizeImportedTrackerModuleAuto(
  importedAuto: (Partial<TrackerModule['auto']> & { mode?: AutoModeOptions }) | undefined,
  baseAuto: TrackerModule['auto'],
): TrackerModule['auto'] {
  if (!importedAuto) {
    return { ...baseAuto };
  }
  if (importedAuto.mode !== undefined && importedAuto.direction === undefined) {
    return {
      enabled: importedAuto.mode !== AutoModeOptions.NONE,
      direction: importedAuto.mode !== AutoModeOptions.NONE ? importedAuto.mode : baseAuto.direction,
    };
  }
  return {
    enabled: importedAuto.enabled ?? baseAuto.enabled,
    direction: importedAuto.direction ?? baseAuto.direction,
  };
}

/** Parses a file's text content into an importable Module shape, or null if it isn't one. */
export function parseImportedTrackerModule(text: string): ImportedTrackerModule | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const parsedRecord = parsed as Record<string, unknown>;
    const module = (parsedRecord.module && typeof parsedRecord.module === 'object'
      ? parsedRecord.module
      : parsedRecord) as Partial<ImportedTrackerModule>;
    if (!module || typeof module !== 'object' || typeof module.name !== 'string' || !module.name.trim()) {
      return null;
    }
    return module as ImportedTrackerModule;
  } catch {
    return null;
  }
}

/**
 * Builds a full Module from an imported (possibly partial/legacy-shaped) Module, appended at the end
 * of `modules`. The Module's embedded preset (or, for an old export, the selected entry of its
 * per-Module list) is merged into `globalPresets`, which may rename it and repoint the selection.
 */
export function createImportedTrackerModule(
  importedModule: ImportedTrackerModule,
  modules: TrackerModule[],
  globalPresets: Record<string, EmbedSnapshotRegexTransformPreset> = {},
  systemPrompts: Record<string, SystemPromptEntry> = {},
  readHostPreset: (name: string) => string | undefined | null = () => undefined,
): TrackerModule {
  const id = createTrackerModuleId(modules, importedModule.id || importedModule.name);
  const base = createDefaultTrackerModule({ id, name: importedModule.name.trim(), order: modules.length });
  const mergedGeneration = { ...base.generation, ...importedModule.generation } as Record<string, any>;
  // Old exports carry the pre-row name/UID lists; convert them and drop the stray keys.
  const worldInfoAllowlist = normalizeWorldInfoAllowlist(importedModule.generation as Record<string, unknown> | undefined);
  delete mergedGeneration.worldInfoAllowlistBookNames;
  delete mergedGeneration.worldInfoAllowlistEntryIds;
  const { transformPresetDefinition, systemPromptDefinition: _systemPromptDefinition, ...moduleFields } = importedModule;
  const injection = { ...base.injection, ...importedModule.injection } as TrackerModule['injection'] & {
    transformPresets?: Record<string, EmbedSnapshotRegexTransformPreset>;
  };
  const embeddedPreset = transformPresetDefinition ?? injection.transformPresets?.[injection.transformPreset];
  delete injection.transformPresets;
  if (embeddedPreset) {
    injection.transformPreset = mergeTransformPresets(globalPresets, injection.transformPreset, embeddedPreset);
  }
  return {
    ...base,
    ...JSON.parse(JSON.stringify(moduleFields)),
    id,
    name: importedModule.name.trim(),
    enabled: importedModule.enabled ?? base.enabled,
    order: modules.length,
    auto: normalizeImportedTrackerModuleAuto(importedModule.auto, base.auto),
    schema: { ...base.schema, ...importedModule.schema },
    prompts: { ...base.prompts, ...importedModule.prompts },
    systemPrompt: importSystemPrompt(importedModule, systemPrompts, readHostPreset, base.systemPrompt.mode),
    connection: { ...base.connection, ...importedModule.connection },
    generation: {
      ...(mergedGeneration as TrackerModule['generation']),
      worldInfoAllowlist,
      // The include list is validated on its own: a missing/malformed/self-less imported value
      // must never leave the Module without its mandatory self entry (settings UI and generation
      // assembly both assume it is always present).
      includeModules: normalizeTrackerModuleIncludeList(mergedGeneration.includeModules, base.generation.includeModules[0].count),
    },
    injection,
    // Imported files never run commands unasked: keep the text, force the script off (malformed values are dropped).
    postGenerationScript:
      typeof importedModule.postGenerationScript?.script === 'string'
        ? { script: importedModule.postGenerationScript.script, enabled: false }
        : undefined,
  };
}
