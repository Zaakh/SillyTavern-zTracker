/**
 * Chooses and runs the correct settings-initialization path at extension startup: fresh-install
 * starter-Module seeding, or the legacy-settings migration pipeline for an existing install.
 * Extracted from src/index.tsx (which is never imported in tests, per repo convention - see
 * CLAUDE.md) so this branch-selection logic itself is unit-testable.
 */
import type { ExtensionSettingsManager } from 'sillytavern-utils-lib';
import { st_echo } from 'sillytavern-utils-lib/config';
import {
  ExtensionSettings,
  migrateCorruptedSchemaPresetRequiredMetadata,
  migrateInvalidNumericSettings,
  migrateLegacyAutoMode,
  migrateLegacyPromptTemplates,
  migrateLegacySettingsToModules,
  migratePromptOverrides,
  migrateSystemPromptsToLibrary,
  migrateTrackerModuleAutoSettings,
  migrateTrackerModuleIncludeLists,
  migrateTransformPresetsToGlobal,
  migrateTrackerModuleSystemPromptContent,
  migrateTrackerModuleWorldInfoAllowlists,
} from './config.js';
import { seedStarterTrackerModules } from './fresh-install-seeding.js';
import { readSystemPromptPresetRaw } from './system-prompt.js';

/**
 * Runs once per extension load, before any settings-dependent UI renders. `isFreshInstall`
 * (from `initializeSettings().oldSettings === null`) selects the path:
 * - Fresh install: seed the shipped starter templates. A seeding failure is caught and logged
 *   here rather than propagated, since it is non-fatal - the existing read-time zero-Modules
 *   recovery fallback (see `getTrackerModule()`) keeps the extension usable either way.
 * - Upgrading install: run the legacy-settings migration pipeline. A failure here propagates to
 *   the caller (matching prior behavior in src/index.tsx, where it surfaced as a data-migration
 *   error toast) since a failed migration can leave settings in an inconsistent state worth
 *   surfacing loudly.
 */
export async function initializeStartupSettings(options: {
  isFreshInstall: boolean;
  settingsManager: Pick<ExtensionSettingsManager<ExtensionSettings>, 'getSettings' | 'saveSettings'>;
  importMetaUrl: string;
  /** Reads a SillyTavern system prompt preset's text for the library migration; defaults to the host preset manager. */
  readHostPreset?: (name: string) => string | undefined | null;
  /** Shows the one warning toast; defaults to SillyTavern's echo. */
  warn?: (message: string) => void;
}): Promise<void> {
  if (options.isFreshInstall) {
    try {
      await seedStarterTrackerModules({ settingsManager: options.settingsManager, importMetaUrl: options.importMetaUrl });
    } catch (error) {
      console.warn('zTracker: failed to seed starter Module templates on fresh install.', error);
    }
    return;
  }

  const settings = options.settingsManager.getSettings();
  // Order matters: migrateTrackerModuleAutoSettings, migrateTrackerModuleIncludeLists, and
  // migrateTrackerModuleSystemPromptContent read/write settings.modules, so they must run after
  // migrateLegacySettingsToModules has populated that collection (array evaluation order below is
  // what enforces this - do not reorder or run these independently).
  const didMigrateLegacySettings = [
    migrateLegacyAutoMode(settings),
    migrateLegacyPromptTemplates(settings),
    migrateCorruptedSchemaPresetRequiredMetadata(settings),
    migrateInvalidNumericSettings(settings),
    migrateLegacySettingsToModules(settings),
    migrateTransformPresetsToGlobal(settings),
    migrateTrackerModuleAutoSettings(settings),
    migrateTrackerModuleIncludeLists(settings),
    migrateTrackerModuleSystemPromptContent(settings),
    migrateTrackerModuleWorldInfoAllowlists(settings),
    migratePromptOverrides(settings),
  ].some(Boolean);

  // Runs on every startup (no global gate): defaults are merged before this, so only a Module
  // leaving the legacy `saved` mode marks it done. Never writes to SillyTavern.
  const library = migrateSystemPromptsToLibrary(settings, options.readHostPreset ?? ((name) => readSystemPromptPresetRaw(name)));
  if (library.emptyModules.length > 0) {
    const message = `zTracker could not recover the system prompt text for: ${library.emptyModules.join(', ')}. Open each Module's System Prompt Source in zTracker settings and enter one.`;
    (options.warn ?? ((text) => void st_echo('warning', text)))(message);
  }

  if (didMigrateLegacySettings || library.changed) {
    options.settingsManager.saveSettings();
  }
}
