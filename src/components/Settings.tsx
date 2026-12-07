import { FC, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { STButton, STConnectionProfileSelect, PresetItem } from 'sillytavern-utils-lib/components/react';
import { ExtensionSettingsManager } from 'sillytavern-utils-lib';
import { st_echo } from 'sillytavern-utils-lib/config';
import {
  ExtensionSettings,
  TrackerModuleSettings,
  TrackerModule,
  CHAT_METADATA_SCHEMA_PRESET_KEY,
  applySettingsToTrackerModule,
  createDefaultTrackerModule,
  createTrackerModuleId,
  getOrderedTrackerModules,
  getSettingsForTrackerModule,
  getTrackerModule,
  normalizeTrackerModuleIncludeList,
  pruneTrackerModuleIncludeReferences,
  purgeTrackerModuleDataFromChat,
  readModuleChatSchemaPresetKey,
  writeModuleChatSchemaPresetKey,
  DEFAULT_SCHEMA_VALUE,
  DEFAULT_SCHEMA_HTML,
  defaultSettings,
  EXTENSION_KEY,
} from '../config.js';
import { useForceUpdate } from '../hooks/useForceUpdate.js';
import { readTextFileViaPicker } from '../file-picker.js';
import {
  checkModuleSystemPromptPresetExists,
  ensureModuleSystemPromptPresetInstalled,
  overwriteModuleSystemPromptPreset,
  getCurrentGlobalSystemPromptName,
  hasSystemPromptPreset,
  listSystemPromptPresetNames,
  shouldWarnAboutSharedSystemPromptSelection,
} from '../system-prompt.js';
import { DiagnosticsSection } from './settings/DiagnosticsSection.js';
import {
  reconcilePresetItems,
  resolvePresetSelection,
} from './settings/preset-state.js';
import { buildExportedTrackerModule, createImportedTrackerModule, parseImportedTrackerModule } from './settings/module-import.js';
import {
  applyModuleActivation,
  getModuleActivation,
  MODULE_ACTIVATION_LABELS,
  type ModuleActivation,
} from './settings/module-activation.js';
import { generateHtmlFromSchema } from './settings/generate-schema-html.js';
import { SchemaGenerationControls } from './settings/SchemaGenerationControls.js';
import { useSchemaGeneration, type SchemaGenerationOptions } from './settings/useSchemaGeneration.js';
import { getGeneratedPresetName } from '../schema-generation.js';
import {
  formatSchemaHtml,
  formatSchemaText,
  getSchemaDialectFindings,
  getSchemaDraftState,
  getSchemaHtmlDraftState,
  shouldSyncSchemaHtmlFromSettings,
  shouldSyncSchemaTextFromSettings,
  validateSchemaPresetDraftPair,
} from './settings/schema-editor-state.js';
import { SettingsSectionDrawer } from './settings/SettingsSectionDrawer.js';
import { TrackerGenerationSection } from './settings/TrackerGenerationSection.js';
import { TrackerInjectionSection } from './settings/TrackerInjectionSection.js';

// Initialize the settings manager once, outside the component
export const settingsManager = new ExtensionSettingsManager<ExtensionSettings>(EXTENSION_KEY, defaultSettings);

type ResolvedSchemaPresetSelection = {
  key: string;
  label: string;
  usedFallback: boolean;
};

type CurrentChatSchemaPresetState = {
  isAvailable: boolean;
  selection: ResolvedSchemaPresetSelection | null;
  storedSchemaKey?: string;
  hasStoredSchemaKey: boolean;
  hasValidStoredSchemaKey: boolean;
};

const MODULE_EXPORT_VERSION = 1;
const ACTIVATION_TOOLTIP =
  'Off: no generation, injection, chaining, or manual menu entry; saved tracker blocks stay visible. Manual: generates only when you trigger it, and is still injected and chainable. Auto: also generates automatically.';
const activationBadgeClass: Record<ModuleActivation, string> = { off: 'is-off', manual: 'is-on', auto: 'is-auto' };

function normalizeModuleOrder(modules: TrackerModule[]): void {
  modules.forEach((module, index) => {
    module.order = index;
  });
}

/**
 * Finds (or self-heals and persists) the currently selected Module within `currentSettings`.
 * `currentSettings.modules` can be a real empty array if every fresh-install seed template failed
 * (see src/fresh-install-seeding.ts) - getTrackerModule()'s read-time recovery fallback is
 * transient and NOT persisted on its own, so without this every field edit here would silently
 * no-op. Mirrors how updateModuleList already self-heals via getOrderedTrackerModules.
 */
function resolveOrCreateModule(currentSettings: ExtensionSettings, moduleId: string): TrackerModule {
  const existing = currentSettings.modules?.find((candidate) => candidate.id === moduleId)
    ?? currentSettings.modules?.[0];
  if (existing) {
    return existing;
  }
  const fallback = getTrackerModule(currentSettings);
  currentSettings.modules = [fallback];
  return fallback;
}

/** Returns the current chat's extension metadata record, creating it only when explicitly requested. */
function getExtensionChatMetadataRecord(chatMetadata: unknown, createIfMissing = false): Record<string, any> | undefined {
  if (!chatMetadata || typeof chatMetadata !== 'object') {
    return undefined;
  }

  const metadataRecord = chatMetadata as Record<string, any>;
  const currentValue = metadataRecord[EXTENSION_KEY];
  if (currentValue && typeof currentValue === 'object') {
    return currentValue as Record<string, any>;
  }

  if (!createIfMissing) {
    return undefined;
  }

  metadataRecord[EXTENSION_KEY] = {};
  return metadataRecord[EXTENSION_KEY] as Record<string, any>;
}

/** Reads the stored schema preset key from the active chat when one exists. */
function readStoredChatSchemaPresetKey(chatMetadata: unknown, moduleId: string): string | undefined {
  return readModuleChatSchemaPresetKey(chatMetadata, moduleId);
}

/** Persists one chat-level schema preset selection when it actually changes. */
async function persistChatSchemaPreset(context: any, schemaPresetKey: string, moduleId: string): Promise<boolean> {
  const extensionMetadata = getExtensionChatMetadataRecord(context?.chatMetadata, true);
  const previousSchemaPresetKey = readStoredChatSchemaPresetKey(context?.chatMetadata, moduleId);
  if (!extensionMetadata || previousSchemaPresetKey === schemaPresetKey) {
    return false;
  }

  writeModuleChatSchemaPresetKey(context?.chatMetadata, schemaPresetKey, moduleId);
  if (typeof context?.saveMetadata === 'function') {
    try {
      await Promise.resolve(context.saveMetadata());
    } catch (error) {
      writeModuleChatSchemaPresetKey(context?.chatMetadata, previousSchemaPresetKey, moduleId);
      console.error('zTracker: failed to save current chat schema preset metadata.', error);
      await st_echo('error', 'Current chat schema preset could not be saved. The selector was reverted.');
      return false;
    }
  } else if (typeof context?.saveMetadataDebounced === 'function') {
    context.saveMetadataDebounced();
  }
  return true;
}

/** Resolves one schema preset key against the current settings and falls back to the active default when missing. */
function resolveSchemaPresetSelection(
  schemaPresets: TrackerModuleSettings['schemaPresets'],
  fallbackKey: string,
  requestedKey?: string,
): ResolvedSchemaPresetSelection | null {
  const presetEntries = Object.entries(schemaPresets ?? {});
  if (presetEntries.length === 0) {
    return null;
  }

  const normalizedFallbackKey = schemaPresets[fallbackKey] ? fallbackKey : presetEntries[0][0];
  const resolvedKey = requestedKey && schemaPresets[requestedKey] ? requestedKey : normalizedFallbackKey;
  return {
    key: resolvedKey,
    label: schemaPresets[resolvedKey]?.name ?? resolvedKey,
    usedFallback: resolvedKey !== requestedKey,
  };
}

/** Reads the active chat schema state from live SillyTavern chat metadata without holding a stale reference. */
function getCurrentChatSchemaPresetState(settings: TrackerModuleSettings, moduleId: string): CurrentChatSchemaPresetState {
  const context = SillyTavern.getContext();
  const chatMetadata = context?.chatMetadata;
  if (!chatMetadata || typeof chatMetadata !== 'object') {
    return {
      isAvailable: false,
      selection: null,
      storedSchemaKey: undefined,
      hasStoredSchemaKey: false,
      hasValidStoredSchemaKey: false,
    };
  }

  const storedSchemaKey = readStoredChatSchemaPresetKey(chatMetadata, moduleId);
  const hasValidStoredSchemaKey = typeof storedSchemaKey === 'string' && !!settings.schemaPresets[storedSchemaKey];
  return {
    isAvailable: true,
    selection: resolveSchemaPresetSelection(settings.schemaPresets, settings.schemaPreset, storedSchemaKey),
    storedSchemaKey,
    hasStoredSchemaKey: typeof storedSchemaKey === 'string' && storedSchemaKey.trim().length > 0,
    hasValidStoredSchemaKey,
  };
}

export const ZTrackerSettings: FC<{
  /** Fires one throwaway structured-output request against a Module's resolved connection and
   * reports whether the response conformed to a trivial test schema - lets a user confirm their
   * backend actually honors the "Enforce schema via grammar sampling" setting before relying on it. */
  testGrammarSchemaEnforcement: (moduleId: string) => Promise<{ supported: boolean; message: string }>;
  /** One request through the global active connection, used by "Generate schema" / "Generate prompts" and their dialogs. */
  requestWithActiveConnection: SchemaGenerationOptions['requestWithActiveConnection'];
  getActiveConnectionLabel: () => string;
}> = ({ testGrammarSchemaEnforcement, requestWithActiveConnection, getActiveConnectionLabel }) => {
  const forceUpdate = useForceUpdate();
  const settings = settingsManager.getSettings();
  const orderedModules = getOrderedTrackerModules(settings, { includeDisabled: true });
  const [selectedModuleId, setSelectedModuleId] = useState(() => orderedModules[0]?.id ?? getTrackerModule(settings).id);
  const selectedModule = orderedModules.find((module) => module.id === selectedModuleId) ?? orderedModules[0] ?? getTrackerModule(settings);
  const moduleSettings = getSettingsForTrackerModule(settings, selectedModule.id);
  const connectionSource = moduleSettings.connectionSource ?? 'saved';
  // Tracks the (Module, schema preset) pair the drafts below were last synced from, so a Module switch is
  // always detected as a selection change even when both Modules use the same schema preset key (e.g. "default").
  const previousSchemaSelectionRef = useRef({ moduleId: selectedModule.id, schemaPreset: moduleSettings.schemaPreset });

  const [diagnosticsText, setDiagnosticsText] = useState<string>('');
  const [systemPromptRefreshRevision, setSystemPromptRefreshRevision] = useState(0);
  const [isRecreatingSystemPrompt, setRecreatingSystemPrompt] = useState(false);
  const [isGenerationOpen, setGenerationOpen] = useState(true);
  const [isInjectionOpen, setInjectionOpen] = useState(true);

  const [schemaText, setSchemaText] = useState(formatSchemaText(moduleSettings.schemaPresets[moduleSettings.schemaPreset]));
  const [schemaHtmlText, setSchemaHtmlText] = useState(formatSchemaHtml(moduleSettings.schemaPresets[moduleSettings.schemaPreset]));

  const updateAndRefresh = useCallback(
    (updater: (currentSettings: ExtensionSettings) => void) => {
      const currentSettings = settingsManager.getSettings();
      updater(currentSettings);
      settingsManager.saveSettings();
      forceUpdate();
    },
    [forceUpdate],
  );

  const updateSelectedModuleAndRefresh = useCallback(
    (updater: (currentSettings: TrackerModuleSettings) => void) => {
      updateAndRefresh((currentSettings) => {
        const module = resolveOrCreateModule(currentSettings, selectedModuleId);
        const moduleDraft = getSettingsForTrackerModule(currentSettings, module.id);
        updater(moduleDraft);
        applySettingsToTrackerModule(module, moduleDraft);
      });
    },
    [selectedModuleId, updateAndRefresh],
  );

  useEffect(() => {
    if (orderedModules.some((module) => module.id === selectedModuleId)) {
      return;
    }
    setSelectedModuleId(orderedModules[0]?.id ?? getTrackerModule(settings).id);
  }, [orderedModules, selectedModuleId, settings]);

  // Memoized data for the schema preset dropdown
  const schemaPresetItems = useMemo((): PresetItem[] => {
    return Object.entries(moduleSettings.schemaPresets).map(([value, preset]) => ({
      value,
      label: preset.name,
    }));
  }, [moduleSettings.schemaPresets]);
  const currentChatSchemaPresetState = getCurrentChatSchemaPresetState(moduleSettings, selectedModule.id);

  const systemPromptItems = useMemo((): PresetItem[] => {
    return listSystemPromptPresetNames().map((name) => ({
      value: name,
      label: name,
    }));
  }, [moduleSettings.trackerSystemPromptMode, moduleSettings.trackerSystemPromptSavedName, systemPromptRefreshRevision]);

  const currentGlobalSystemPromptName = getCurrentGlobalSystemPromptName();
  const showSharedSystemPromptWarning = shouldWarnAboutSharedSystemPromptSelection(moduleSettings);
  const showMissingSavedSystemPromptWarning =
    moduleSettings.trackerSystemPromptMode === 'saved' &&
    moduleSettings.trackerSystemPromptSavedName.trim().length > 0 &&
    systemPromptItems.length > 0 &&
    !hasSystemPromptPreset(moduleSettings.trackerSystemPromptSavedName);
  // Only Modules with their own shipped/imported prompt text can self-heal a missing preset -
  // hand-created or legacy-migrated Modules keep today's warn-only behavior (see system-prompt.ts).
  // checkModuleSystemPromptPresetExists reports `true` (nothing to recreate) for content-less
  // Modules, so this also implicitly gates the action on non-empty content.
  const showRecreateSystemPromptAction = showMissingSavedSystemPromptWarning && !checkModuleSystemPromptPresetExists(selectedModule);

  const refreshSystemPromptState = useCallback(() => {
    setSystemPromptRefreshRevision((revision) => revision + 1);
  }, []);

  const recreateModuleSystemPromptPreset = useCallback(async () => {
    setRecreatingSystemPrompt(true);
    try {
      const installed = await ensureModuleSystemPromptPresetInstalled(selectedModule);
      if (installed) {
        refreshSystemPromptState();
      }
    } finally {
      setRecreatingSystemPrompt(false);
    }
  }, [selectedModule, refreshSystemPromptState]);

  const activeSchemaText = formatSchemaText(moduleSettings.schemaPresets[moduleSettings.schemaPreset]);
  const schemaDraftState = getSchemaDraftState({ currentText: schemaText, persistedText: activeSchemaText });
  const activeSchemaHtml = formatSchemaHtml(moduleSettings.schemaPresets[moduleSettings.schemaPreset]);
  const schemaHtmlDraftState = getSchemaHtmlDraftState({ currentText: schemaHtmlText, persistedText: activeSchemaHtml });

  // Dialect findings for the current Schema JSON draft (openspec: add-schema-dialect-lint). Error-level
  // findings gate the Schema JSON save action below; warnings/info are shown but never block either save.
  const schemaDialectFindings = useMemo(
    () => getSchemaDialectFindings({
      schemaText,
      promptEngineeringMode: moduleSettings.promptEngineeringMode,
      grammarEnforcementEnabled: moduleSettings.grammarEnforcementEnabled,
    }),
    [schemaText, moduleSettings.promptEngineeringMode, moduleSettings.grammarEnforcementEnabled],
  );
  const schemaDialectErrorCount = schemaDialectFindings.filter((finding) => finding.severity === 'error').length;

  // Saving Schema JSON and saving Schema HTML are gated independently (D11): each is validated against
  // the *other* draft's currently persisted value, not its unsaved sibling draft, so persisting one
  // artifact never silently adopts the other's unsaved edit.
  const schemaJsonPairValidation = useMemo(
    () => (schemaDraftState.isValid ? validateSchemaPresetDraftPair({ schemaText, schemaHtmlText: activeSchemaHtml }) : { isValid: true }),
    [schemaDraftState.isValid, schemaText, activeSchemaHtml],
  );
  const schemaHtmlPairValidation = useMemo(
    () => (schemaHtmlDraftState.isValid ? validateSchemaPresetDraftPair({ schemaText: activeSchemaText, schemaHtmlText }) : { isValid: true }),
    [schemaHtmlDraftState.isValid, activeSchemaText, schemaHtmlText],
  );
  // When BOTH drafts are edited (e.g. a field rename touching JSON and HTML), neither side may render
  // against the other's persisted value on its own; if the edited pair is valid together and the JSON
  // has no dialect errors, either Save button persists both drafts in one step.
  const bothDraftsEdited = schemaDraftState.isDirty && schemaHtmlDraftState.isDirty;
  const editedPairValidation = useMemo(
    () => (bothDraftsEdited && schemaDraftState.isValid && schemaHtmlDraftState.isValid
      ? validateSchemaPresetDraftPair({ schemaText, schemaHtmlText })
      : { isValid: false }),
    [bothDraftsEdited, schemaDraftState.isValid, schemaHtmlDraftState.isValid, schemaText, schemaHtmlText],
  );
  const canSaveEditedPair = editedPairValidation.isValid && schemaDialectErrorCount === 0;
  const schemaJsonCanSave = canSaveEditedPair ||
    (schemaDraftState.isDirty && schemaDraftState.isValid && schemaDialectErrorCount === 0 && schemaJsonPairValidation.isValid);
  const schemaHtmlCanSave = canSaveEditedPair ||
    (schemaHtmlDraftState.isDirty && schemaHtmlDraftState.isValid && schemaHtmlPairValidation.isValid);
  // Pair errors against the persisted counterpart are moot while the edited pair itself saves cleanly.
  const schemaJsonPairError = canSaveEditedPair || schemaJsonPairValidation.isValid ? undefined : schemaJsonPairValidation.errorMessage;
  const schemaHtmlPairError = canSaveEditedPair || schemaHtmlPairValidation.isValid ? undefined : schemaHtmlPairValidation.errorMessage;

  useEffect(() => {
    const activeSelectionChanged =
      previousSchemaSelectionRef.current.moduleId !== selectedModule.id ||
      previousSchemaSelectionRef.current.schemaPreset !== moduleSettings.schemaPreset;
    previousSchemaSelectionRef.current = { moduleId: selectedModule.id, schemaPreset: moduleSettings.schemaPreset };

    if (
      shouldSyncSchemaTextFromSettings({
        currentText: schemaText,
        persistedText: activeSchemaText,
        activeSelectionChanged,
      }) &&
      schemaText !== activeSchemaText
    ) {
      setSchemaText(activeSchemaText);
    }

    if (
      shouldSyncSchemaHtmlFromSettings({
        currentText: schemaHtmlText,
        persistedText: activeSchemaHtml,
        activeSelectionChanged,
      }) &&
      schemaHtmlText !== activeSchemaHtml
    ) {
      setSchemaHtmlText(activeSchemaHtml);
    }
  }, [activeSchemaHtml, activeSchemaText, schemaHtmlText, schemaText, selectedModule.id, moduleSettings.schemaPreset]);

  // Handler for when a new schema preset is selected
  const handleSchemaPresetChange = (newValue?: string) => {
    let nextSchemaText: string | undefined;
    let nextSchemaHtmlText: string | undefined;

    updateSelectedModuleAndRefresh((currentSettings) => {
      const selection = resolvePresetSelection(currentSettings.schemaPresets, newValue);
      if (!selection) {
        return;
      }

      currentSettings.schemaPreset = selection.key;
      nextSchemaText = formatSchemaText(selection.preset);
      nextSchemaHtmlText = formatSchemaHtml(selection.preset);
    });

    if (nextSchemaText !== undefined) {
      setSchemaText(nextSchemaText);
    }

    if (nextSchemaHtmlText !== undefined) {
      setSchemaHtmlText(nextSchemaHtmlText);
    }
  };

  // Renames the active preset key in-place so chat metadata and unsaved drafts stay attached to the same preset.
  const handleSchemaPresetRename = (currentKey: string, newKey: string) => {
    if (!currentKey || !newKey || currentKey === newKey) {
      return;
    }

    let shouldMigrateChatSchemaState = false;
    let renamedActivePreset = false;

    updateSelectedModuleAndRefresh((currentSettings) => {
      const currentPreset = currentSettings.schemaPresets[currentKey];
      if (!currentPreset || currentSettings.schemaPresets[newKey]) {
        return;
      }

      const nextSchemaPresets = Object.fromEntries(
        Object.entries(currentSettings.schemaPresets).map(([presetKey, preset]) => (
          presetKey === currentKey
            ? [[newKey, { ...preset, name: newKey }]]
            : [[presetKey, preset]]
        )).flat(),
      ) as TrackerModuleSettings['schemaPresets'];

      currentSettings.schemaPresets = nextSchemaPresets;
      if (currentSettings.schemaPreset === currentKey) {
        currentSettings.schemaPreset = newKey;
        renamedActivePreset = true;
      }

      const context = SillyTavern.getContext();
      if (readStoredChatSchemaPresetKey(context?.chatMetadata, selectedModule.id) === currentKey) {
        shouldMigrateChatSchemaState = true;
      }
    });

    if (renamedActivePreset) {
      previousSchemaSelectionRef.current = { moduleId: selectedModule.id, schemaPreset: newKey };
    }

    if (shouldMigrateChatSchemaState) {
      const context = SillyTavern.getContext();
      void persistChatSchemaPreset(context, newKey, selectedModule.id).finally(() => {
        forceUpdate();
      });
    }
  };

  // Persists the active chat schema preset without changing the global default or preset editor selection.
  const handleCurrentChatSchemaPresetChange = async (newValue?: string) => {
    const context = SillyTavern.getContext();
    const chatMetadata = context?.chatMetadata;
    if (!chatMetadata || typeof chatMetadata !== 'object') {
      return;
    }

    const selection = resolveSchemaPresetSelection(moduleSettings.schemaPresets, moduleSettings.schemaPreset, newValue);
    if (!selection) {
      return;
    }

    const storedSchemaPresetKey = readStoredChatSchemaPresetKey(chatMetadata, selectedModule.id);
    if (storedSchemaPresetKey === selection.key) {
      return;
    }

    await persistChatSchemaPreset(context, selection.key, selectedModule.id);
    forceUpdate();
  };

  // Handler for when the list of presets is modified (created, renamed, deleted)
  const handleSchemaPresetsListChange = (newItems: PresetItem[]) => {
    let nextSchemaText = '';
    let nextSchemaHtmlText = '';
    let preservesActiveDrafts = false;
    let nextChatSchemaSelectionKey: string | undefined;

    updateSelectedModuleAndRefresh((currentSettings) => {
      const context = SillyTavern.getContext();
      const storedChatSchemaKey = readStoredChatSchemaPresetKey(context?.chatMetadata, selectedModule.id);
      const nextState = reconcilePresetItems(currentSettings.schemaPresets, currentSettings.schemaPreset, newItems);
      preservesActiveDrafts = nextState.preservesActiveDrafts;
      currentSettings.schemaPreset = nextState.activeKey;
      currentSettings.schemaPresets = nextState.presets;
      nextSchemaText = formatSchemaText(nextState.presets[nextState.activeKey]);
      nextSchemaHtmlText = formatSchemaHtml(nextState.presets[nextState.activeKey]);

      if (storedChatSchemaKey && !nextState.presets[storedChatSchemaKey]) {
        const nextChatSelection = resolveSchemaPresetSelection(nextState.presets, nextState.activeKey, storedChatSchemaKey);
        if (nextChatSelection) {
          nextChatSchemaSelectionKey = nextChatSelection.key;
        }
      }
    });

    if (!preservesActiveDrafts) {
      setSchemaText(nextSchemaText);
      setSchemaHtmlText(nextSchemaHtmlText);
    }

    if (nextChatSchemaSelectionKey) {
      const context = SillyTavern.getContext();
      void persistChatSchemaPreset(context, nextChatSchemaSelectionKey, selectedModule.id).finally(() => {
        forceUpdate();
      });
    }
  };


  // Handler for the schema JSON textarea
  const handleSchemaValueChange = (newSchemaText: string) => {
    // Keep the JSON draft local until the user explicitly saves it.
    setSchemaText(newSchemaText);
  };

  // Persists the selected draft(s) into the active preset, leaving the other field's persisted value untouched.
  const persistSchemaDrafts = (options: { json: boolean; html: boolean }) => {
    const parsedJson = options.json ? JSON.parse(schemaText) : undefined;
    let nextSchemaText = schemaText;
    let nextSchemaHtmlValue = schemaHtmlText;
    updateSelectedModuleAndRefresh((currentSettings) => {
      const preset = currentSettings.schemaPresets[currentSettings.schemaPreset];
      if (!preset) {
        return;
      }

      const nextPreset = {
        ...preset,
        ...(options.json ? { value: parsedJson } : {}),
        ...(options.html ? { html: schemaHtmlText } : {}),
      };
      currentSettings.schemaPresets = {
        ...currentSettings.schemaPresets,
        [currentSettings.schemaPreset]: nextPreset,
      };
      nextSchemaText = formatSchemaText(nextPreset);
      nextSchemaHtmlValue = formatSchemaHtml(nextPreset);
    });
    if (options.json) setSchemaText(nextSchemaText);
    if (options.html) setSchemaHtmlText(nextSchemaHtmlValue);
  };

  // Saves only the Schema JSON draft (D11), or both drafts when both were edited and save cleanly together.
  const saveSchemaJsonValue = () => {
    if (schemaJsonCanSave) {
      persistSchemaDrafts({ json: true, html: canSaveEditedPair });
    }
  };

  // Saves only the Schema HTML draft (D11), or both drafts when both were edited and save cleanly together.
  const saveSchemaHtmlValue = () => {
    if (schemaHtmlCanSave) {
      persistSchemaDrafts({ json: canSaveEditedPair, html: true });
    }
  };

  // Handler for the schema HTML textarea
  const handleSchemaHtmlChange = (newHtml: string) => {
    // Keep the HTML draft local until the user explicitly saves it.
    setSchemaHtmlText(newHtml);
  };

  // Only reachable while the Schema JSON draft parses successfully, matching the Save button's disabled-when-invalid
  // pattern. Reuses schemaDraftState's already-computed validity instead of re-parsing schemaText here.
  const canGenerateSchemaHtml = schemaDraftState.isValid;

  // Mechanically derives an HTML draft from the current Schema JSON draft. Always overwrites the
  // HTML draft (no confirm popup, no persistence until a separate explicit Save), same as typing by hand.
  const generateSchemaHtmlFromSchema = () => {
    if (!canGenerateSchemaHtml) {
      return;
    }
    setSchemaHtmlText(generateHtmlFromSchema(JSON.parse(schemaText)));
  };

  // Persists generated prompts for the captured Module id (never "the selected Module"): content, base
  // prompt and saved-preset mode in one change, after the preset itself saved. Throws before modifying anything.
  const applyGeneratedPrompts = useCallback(
    async (moduleId: string, generated: { systemPrompt: string; prompt: string }) => {
      const target = settingsManager.getSettings().modules?.find((candidate) => candidate.id === moduleId);
      if (!target) throw new Error('The Module was removed while prompts were being generated.');
      const savedName = getGeneratedPresetName(moduleId);
      const saved = await overwriteModuleSystemPromptPreset({
        systemPrompt: { mode: 'saved', savedName, content: generated.systemPrompt },
      });
      if (!saved) throw new Error('Could not save the system prompt preset in SillyTavern.');
      updateAndRefresh((currentSettings) => {
        const module = currentSettings.modules.find((candidate) => candidate.id === moduleId);
        if (!module) return;
        module.systemPrompt = { ...module.systemPrompt, mode: 'saved', savedName, content: generated.systemPrompt };
        module.prompts = { ...module.prompts, prompt: generated.prompt };
      });
      refreshSystemPromptState();
    },
    [updateAndRefresh, refreshSystemPromptState],
  );

  const activeConnectionLabel = getActiveConnectionLabel();
  const schemaGeneration = useSchemaGeneration({
    module: selectedModule,
    schemaPresetKey: moduleSettings.schemaPreset,
    schemaText,
    schemaDraftIsValid: schemaDraftState.isValid,
    promptEngineeringMode: moduleSettings.promptEngineeringMode,
    grammarEnforcementEnabled: moduleSettings.grammarEnforcementEnabled,
    setSchemaText: handleSchemaValueChange,
    applyGeneratedPrompts,
    requestWithActiveConnection,
    overrideStore: settingsManager,
    activeConnectionLabel,
  });
  const schemaGenerationControls = (
    <SchemaGenerationControls
      brief={schemaGeneration.brief}
      onBriefChange={(brief) =>
        updateAndRefresh((currentSettings) => {
          resolveOrCreateModule(currentSettings, selectedModuleId).designBrief = brief;
        })
      }
      activeConnectionLabel={activeConnectionLabel}
      canGenerateSchema={schemaGeneration.canGenerateSchema}
      canGeneratePrompts={schemaGeneration.canGeneratePrompts}
      isRunning={schemaGeneration.isRunning}
      replacesDraft={schemaGeneration.replacesDraft}
      status={schemaGeneration.status}
      onGenerateSchema={schemaGeneration.generateSchema}
      onGenerateSchemaAdvanced={schemaGeneration.generateSchemaAdvanced}
      onGeneratePromptsAdvanced={schemaGeneration.generatePromptsAdvanced}
      onCancel={schemaGeneration.cancel}
    />
  );

  // Restore the current schema preset to its default values
  const restoreSchemaToDefault = async () => {
    const confirm = await SillyTavern.getContext().Popup.show.confirm(
      'Restore Default',
      'Are you sure you want to restore the default schema and HTML for this preset?',
    );
    if (!confirm) return;

    let nextSchemaText = '';
    let nextSchemaHtmlText = '';
    updateSelectedModuleAndRefresh((currentSettings) => {
      const preset = currentSettings.schemaPresets[currentSettings.schemaPreset];
      if (preset) {
        currentSettings.schemaPresets = {
          ...currentSettings.schemaPresets,
          [currentSettings.schemaPreset]: {
            ...preset,
            value: DEFAULT_SCHEMA_VALUE,
            html: DEFAULT_SCHEMA_HTML,
          },
        };
        nextSchemaText = formatSchemaText(currentSettings.schemaPresets[currentSettings.schemaPreset]);
        nextSchemaHtmlText = formatSchemaHtml(currentSettings.schemaPresets[currentSettings.schemaPreset]);
      }
    });
    setSchemaText(nextSchemaText);
    setSchemaHtmlText(nextSchemaHtmlText);
  };

  const updateModuleList = (updater: (modules: TrackerModule[]) => string | undefined) => {
    let nextSelectedModuleId: string | undefined;
    updateAndRefresh((currentSettings) => {
      currentSettings.modules = getOrderedTrackerModules(currentSettings, { includeDisabled: true }).map((module) => ({
        ...module,
        schema: { ...module.schema, presets: JSON.parse(JSON.stringify(module.schema.presets)) },
        prompts: { ...module.prompts },
        systemPrompt: { ...module.systemPrompt },
        connection: { ...module.connection },
        generation: {
          ...module.generation,
          worldInfoAllowlist: module.generation.worldInfoAllowlist.map((row) => ({ ...row, activeVia: [...row.activeVia], entryIds: [...row.entryIds] })),
          includeModules: module.generation.includeModules.map((entry) => ({ ...entry })),
        },
        injection: { ...module.injection },
        auto: { ...module.auto },
      }));
      nextSelectedModuleId = updater(currentSettings.modules);
      normalizeModuleOrder(currentSettings.modules);
    });
    if (nextSelectedModuleId) {
      setSelectedModuleId(nextSelectedModuleId);
    }
  };

  const addModule = () => {
    updateModuleList((modules) => {
      const id = createTrackerModuleId(modules, 'module');
      modules.push(createDefaultTrackerModule({ id, name: `Module ${modules.length + 1}`, order: modules.length }));
      return id;
    });
  };

  const cloneModule = () => {
    updateModuleList((modules) => {
      const source = modules.find((module) => module.id === selectedModule.id);
      if (!source) {
        return undefined;
      }
      const id = createTrackerModuleId(modules, `${source.id}-copy`);
      modules.push({ ...JSON.parse(JSON.stringify(source)), id, name: `${source.name} Copy`, order: modules.length });
      return id;
    });
  };

  const moveSelectedModule = (direction: -1 | 1) => {
    updateModuleList((modules) => {
      const index = modules.findIndex((module) => module.id === selectedModule.id);
      const nextIndex = index + direction;
      if (index < 0 || nextIndex < 0 || nextIndex >= modules.length) {
        return undefined;
      }
      [modules[index], modules[nextIndex]] = [modules[nextIndex], modules[index]];
      return selectedModuleId;
    });
  };

  const deleteSelectedModule = async () => {
    if (orderedModules.length <= 1) {
      await st_echo('warning', 'At least one Module is required.');
      return;
    }

    const confirmed = await SillyTavern.getContext().Popup.show.confirm(
      'Delete Module',
      `Delete "${selectedModule.name}" and its saved tracker data in this chat?`,
    );
    if (!confirmed) {
      return;
    }

    const context = SillyTavern.getContext();
    purgeTrackerModuleDataFromChat(context?.chat, selectedModule.id);
    if (typeof context?.saveChat === 'function') {
      await Promise.resolve(context.saveChat());
    }

    updateModuleList((modules) => {
      const index = modules.findIndex((module) => module.id === selectedModule.id);
      const [deletedModule] = modules.splice(index, 1);
      if (deletedModule) {
        pruneTrackerModuleIncludeReferences(modules, deletedModule.id);
      }
      return modules[Math.max(0, index - 1)]?.id ?? modules[0]?.id;
    });
  };

  const exportSelectedModule = () => {
    const payload = JSON.stringify({ version: MODULE_EXPORT_VERSION, module: buildExportedTrackerModule(selectedModule, settings.transformPresets) }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${selectedModule.id || 'ztracker-module'}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importModule = async () => {
    const importedText = await readTextFileViaPicker('application/json,.json');
    if (importedText === null) {
      return;
    }
    const importedModule = parseImportedTrackerModule(importedText);
    if (!importedModule) {
      await st_echo('warning', 'The selected file is not a valid zTracker Module export.');
      return;
    }

    let importedName = '';
    let importedModuleRef: TrackerModule | undefined;
    updateModuleList((modules) => {
      const module = createImportedTrackerModule(importedModule, modules, settingsManager.getSettings().transformPresets);
      importedName = module.name;
      importedModuleRef = module;
      modules.push(module);
      return module.id;
    });
    if (importedModuleRef) {
      // Auto-installs the imported Module's own system-prompt preset (if it carries content) before
      // the success toast, so it's usable immediately without a reload - see system-prompt.ts.
      await ensureModuleSystemPromptPresetInstalled(importedModuleRef);
      refreshSystemPromptState();
    }
    await st_echo('success', `Imported Module "${importedName}".`);
  };

  const selectedModuleIndex = orderedModules.findIndex((module) => module.id === selectedModule.id);

  return (
    <div className="ztracker-settings">
      <div className="inline-drawer">
        <div className="inline-drawer-toggle inline-drawer-header">
          <b>zTracker</b>
          <div className="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div className="inline-drawer-content">
          <div className="ztracker-container">
            <div className="setting-row">
              <div className="ztracker-module-header">
                <label>Modules</label>
                <div className="ztracker-button-row">
                  <STButton type="button" onClick={addModule}>
                    <i className="fa-solid fa-plus" aria-hidden="true"></i> Add
                  </STButton>
                  <STButton type="button" onClick={() => void importModule()}>
                    <i className="fa-solid fa-file-import" aria-hidden="true"></i> Import
                  </STButton>
                </div>
              </div>
              <div className="ztracker-module-manager">
                <div className="ztracker-module-list">
                  {orderedModules.map((module, index) => {
                    const isSelected = module.id === selectedModule.id;
                    return (
                      <button
                        key={module.id}
                        type="button"
                        aria-pressed={isSelected}
                        className={`ztracker-module-row ${isSelected ? 'is-selected' : ''} ${module.enabled ? '' : 'is-disabled'}`}
                        onClick={() => setSelectedModuleId(module.id)}
                      >
                        <span className="ztracker-module-row-marker fa-solid fa-pen" aria-hidden="true"></span>
                        <span className="ztracker-module-row-position">{index + 1}.</span>
                        <span className="ztracker-module-row-name">{module.name}</span>
                        <span className="ztracker-module-row-badges">
                          <span className={`ztracker-module-badge ${activationBadgeClass[getModuleActivation(module)]}`}>
                            {MODULE_ACTIVATION_LABELS[getModuleActivation(module)]}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="ztracker-button-row">
                  <div className="ztracker-button-group">
                    <STButton type="button" disabled={selectedModuleIndex <= 0} onClick={() => moveSelectedModule(-1)}>
                      <i className="fa-solid fa-arrow-up" aria-hidden="true"></i> Up
                    </STButton>
                    <STButton
                      type="button"
                      disabled={selectedModuleIndex < 0 || selectedModuleIndex >= orderedModules.length - 1}
                      onClick={() => moveSelectedModule(1)}
                    >
                      <i className="fa-solid fa-arrow-down" aria-hidden="true"></i> Down
                    </STButton>
                  </div>
                  <div className="ztracker-button-group">
                    <STButton type="button" onClick={cloneModule}>
                      <i className="fa-solid fa-clone" aria-hidden="true"></i> Clone
                    </STButton>
                    <STButton type="button" onClick={exportSelectedModule}>
                      <i className="fa-solid fa-file-export" aria-hidden="true"></i> Export
                    </STButton>
                  </div>
                  <STButton
                    type="button"
                    className="ztracker-btn-danger ztracker-button-row-end"
                    disabled={orderedModules.length <= 1}
                    onClick={() => void deleteSelectedModule()}
                  >
                    <i className="fa-solid fa-trash" aria-hidden="true"></i> Delete
                  </STButton>
                </div>
                <small className="notes">A Module can only chain in the history of Modules listed above it.</small>
              </div>
            </div>

            <div className="ztracker-module-detail">
              <div className="ztracker-module-detail-header">
                <span className="fa-solid fa-pen-to-square" aria-hidden="true"></span>
                <span>
                  Editing module: <strong>{selectedModule.name}</strong>
                </span>
              </div>

              <div className="setting-row">
                <label title="Human-readable Module name shown in settings and tracker output.">Module Name</label>
                <input
                  className="text_pole"
                  value={selectedModule.name}
                  onChange={(e) => updateAndRefresh((currentSettings) => {
                    const module = resolveOrCreateModule(currentSettings, selectedModule.id);
                    module.name = e.target.value;
                  })}
                />
              </div>

            <div className="setting-row">
              <label title={ACTIVATION_TOOLTIP}>Module State</label>
              <select
                className="text_pole"
                title={ACTIVATION_TOOLTIP}
                value={getModuleActivation(selectedModule)}
                onChange={(e) => updateAndRefresh((currentSettings) => {
                  const module = resolveOrCreateModule(currentSettings, selectedModule.id);
                  applyModuleActivation(module, e.target.value as ModuleActivation);
                })}
              >
                <option value="off">{MODULE_ACTIVATION_LABELS.off}</option>
                <option value="manual">{MODULE_ACTIVATION_LABELS.manual}</option>
                <option value="auto">{MODULE_ACTIVATION_LABELS.auto}</option>
              </select>
            </div>

            <div className="setting-row">
              <label title="Choose whether zTracker uses the currently active SillyTavern connection or a specific saved connection profile.">Connection Source</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
                <select
                  className="text_pole"
                  title="Choose whether zTracker uses the currently active SillyTavern connection or a specific saved connection profile."
                  value={connectionSource}
                  onChange={(e) =>
                    updateSelectedModuleAndRefresh((s) => {
                      s.connectionSource = e.target.value as TrackerModuleSettings['connectionSource'];
                    })
                  }
                >
                  <option value="active">Use current active SillyTavern connection</option>
                  <option value="saved">Use selected saved connection profile</option>
                </select>
                {connectionSource === 'active' && (
                  <small>
                    zTracker follows the live SillyTavern connection currently in use, including active unsaved connection changes.
                  </small>
                )}
              </div>
            </div>

            {connectionSource === 'saved' && (
              <div className="setting-row">
                <label title="Which saved SillyTavern Connection Profile zTracker uses when generating trackers.">Connection Profile</label>
                <STConnectionProfileSelect
                  initialSelectedProfileId={moduleSettings.profileId}
                  onChange={(profile) =>
                    updateSelectedModuleAndRefresh((s) => {
                      s.profileId = profile?.id ?? '';
                    })
                  }
                />
              </div>
            )}

            <SettingsSectionDrawer
              title="Tracker Generation"
              isOpen={isGenerationOpen}
              onToggle={() => setGenerationOpen((value) => !value)}
            >
              <TrackerGenerationSection
                settings={moduleSettings}
                selectedModule={selectedModule}
                updateAndRefresh={updateSelectedModuleAndRefresh}
                updateSelectedModule={(updater) =>
                  updateAndRefresh((currentSettings) => updater(resolveOrCreateModule(currentSettings, selectedModuleId)))
                }
                testGrammarSchemaEnforcement={testGrammarSchemaEnforcement}
                schemaPresetItems={schemaPresetItems}
                currentChatSchemaPresetKey={currentChatSchemaPresetState.selection?.key}
                currentChatSchemaPresetLabel={currentChatSchemaPresetState.selection?.label}
                currentChatSchemaPresetUsesDefault={!!currentChatSchemaPresetState.selection?.usedFallback}
                currentChatSchemaPresetAvailable={currentChatSchemaPresetState.isAvailable}
                currentChatSchemaPresetStoredKey={currentChatSchemaPresetState.storedSchemaKey}
                currentChatSchemaPresetHasStoredValue={currentChatSchemaPresetState.hasStoredSchemaKey}
                currentChatSchemaPresetHasValidStoredValue={currentChatSchemaPresetState.hasValidStoredSchemaKey}
                handleSchemaPresetChange={handleSchemaPresetChange}
                handleSchemaPresetRename={handleSchemaPresetRename}
                handleCurrentChatSchemaPresetChange={handleCurrentChatSchemaPresetChange}
                handleSchemaPresetsListChange={handleSchemaPresetsListChange}
                schemaText={schemaText}
                schemaTextHasError={!schemaDraftState.isValid}
                schemaTextError={schemaDraftState.errorMessage}
                schemaTextHasUnsavedChanges={schemaDraftState.isDirty}
                schemaTextCanSave={schemaJsonCanSave}
                schemaDialectFindings={schemaDialectFindings}
                schemaHtmlText={schemaHtmlText}
                schemaHtmlTextHasError={!schemaHtmlDraftState.isValid}
                schemaHtmlTextError={schemaHtmlDraftState.errorMessage}
                schemaHtmlTextHasUnsavedChanges={schemaHtmlDraftState.isDirty}
                schemaHtmlTextCanSave={schemaHtmlCanSave}
                schemaJsonPairError={schemaJsonPairError}
                schemaHtmlPairError={schemaHtmlPairError}
                handleSchemaValueChange={handleSchemaValueChange}
                handleSchemaHtmlChange={handleSchemaHtmlChange}
                saveSchemaValue={saveSchemaJsonValue}
                saveSchemaHtmlValue={saveSchemaHtmlValue}
                restoreSchemaToDefault={restoreSchemaToDefault}
                canGenerateSchemaHtml={canGenerateSchemaHtml}
                generateSchemaHtmlFromSchema={generateSchemaHtmlFromSchema}
                schemaGenerationControls={schemaGenerationControls}
                systemPromptItems={systemPromptItems}
                refreshSystemPromptState={refreshSystemPromptState}
                showMissingSavedSystemPromptWarning={showMissingSavedSystemPromptWarning}
                showSharedSystemPromptWarning={showSharedSystemPromptWarning}
                showRecreateSystemPromptAction={showRecreateSystemPromptAction}
                recreateModuleSystemPromptPreset={recreateModuleSystemPromptPreset}
                isRecreatingSystemPrompt={isRecreatingSystemPrompt}
                currentGlobalSystemPromptName={currentGlobalSystemPromptName}
              />
            </SettingsSectionDrawer>

            <SettingsSectionDrawer
              title="Tracker Injection"
              isOpen={isInjectionOpen}
              onToggle={() => setInjectionOpen((value) => !value)}
            >
              <TrackerInjectionSection settings={moduleSettings} updateAndRefresh={updateSelectedModuleAndRefresh} updateGlobal={updateAndRefresh} moduleId={selectedModule.id} />
            </SettingsSectionDrawer>
            </div>

            <DiagnosticsSection
              settings={settings}
              debugLogging={!!settings.debugLogging}
              setDebugLogging={(value) =>
                updateAndRefresh((s) => {
                  s.debugLogging = value;
                })
              }
              diagnosticsText={diagnosticsText}
              setDiagnosticsText={setDiagnosticsText}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
