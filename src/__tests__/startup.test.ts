/**
 * @jest-environment node
 */

/**
 * Covers src/startup.ts's branch-selection logic (fresh-install seeding vs. legacy-settings
 * migration) in isolation, since src/index.tsx itself is never imported in tests (see CLAUDE.md).
 */
import { jest } from '@jest/globals';

const seedStarterTrackerModulesMock = jest.fn(async () => []);

jest.unstable_mockModule('../fresh-install-seeding.js', () => ({
  seedStarterTrackerModules: seedStarterTrackerModulesMock,
}));

jest.unstable_mockModule('sillytavern-utils-lib/config', () => ({ st_echo: jest.fn() }));

const { initializeStartupSettings } = await import('../startup.js');
const { defaultSettings } = await import('../config.js');

function makeLegacySettings() {
  return {
    version: '0.1.0',
    formatVersion: 'F_1.0',
    modules: [],
    debugLogging: false,
    connectionSource: 'active',
    profileId: '',
    trackerSystemPromptMode: 'profile',
    trackerSystemPromptSavedName: '',
    maxResponseToken: 16000,
    schemaPreset: 'default',
    schemaPresets: {},
    prompt: 'a prompt',
    skipFirstXMessages: 0,
    includeLastXMessages: 0,
    skipCharacterCardInTrackerGeneration: false,
    trackerGenerationConversationRoleMode: 'preserve',
    includeLastXZTrackerMessages: 1,
    embedZTrackerRole: 'user',
    embedZTrackerAsCharacter: false,
    embedZTrackerSnapshotHeader: 'Tracker:',
    embedZTrackerSnapshotTransformPreset: 'default',
    embedZTrackerSnapshotTransformPresets: {},
    promptEngineeringMode: 'native',
    trackerWorldInfoPolicyMode: 'include_all',
  } as any;
}

describe('initializeStartupSettings', () => {
  beforeEach(() => {
    seedStarterTrackerModulesMock.mockClear();
    seedStarterTrackerModulesMock.mockImplementation(async () => []);
  });

  test('fresh install seeds starter templates and never runs the legacy migration pipeline', async () => {
    const settings: any = { version: '0.1.0', formatVersion: 'F_2.0', modules: [], debugLogging: false };
    const settingsManager = { getSettings: () => settings, saveSettings: jest.fn() };

    await initializeStartupSettings({ isFreshInstall: true, settingsManager, importMetaUrl: 'file:///dist/index.js' });

    expect(seedStarterTrackerModulesMock).toHaveBeenCalledTimes(1);
    expect(seedStarterTrackerModulesMock).toHaveBeenCalledWith({ settingsManager, importMetaUrl: 'file:///dist/index.js' });
    // Guards the bug this test was added for: the legacy migration pipeline must not run on a
    // fresh install - it would otherwise fabricate a legacy "Default" module before seeding
    // could populate anything real (settings.modules would go from [] to [Default] here).
    expect(settings.modules).toEqual([]);
  });

  test('a seeding failure on a fresh install is caught, not thrown', async () => {
    seedStarterTrackerModulesMock.mockRejectedValueOnce(new Error('network down'));
    const settings: any = { version: '0.1.0', formatVersion: 'F_2.0', modules: [], debugLogging: false };
    const settingsManager = { getSettings: () => settings, saveSettings: jest.fn() };

    await expect(
      initializeStartupSettings({ isFreshInstall: true, settingsManager, importMetaUrl: 'file:///dist/index.js' }),
    ).resolves.toBeUndefined();
  });

  test('an upgrading install runs the legacy migration pipeline once, without seeding', async () => {
    const settings = makeLegacySettings();
    const saveSettings = jest.fn();
    const settingsManager = { getSettings: () => settings, saveSettings };

    await initializeStartupSettings({ isFreshInstall: false, settingsManager, importMetaUrl: 'file:///dist/index.js' });

    expect(seedStarterTrackerModulesMock).not.toHaveBeenCalled();
    expect(settings.modules).toHaveLength(1);
    expect(settings.formatVersion).toBe('F_2.0');
    expect(settings.modules[0].systemPrompt.content).toBe('');
    expect(saveSettings).toHaveBeenCalledTimes(1);
  });

  test('an upgrading install with corrupted (empty) modules on an already-current format still recovers a module', async () => {
    // Not a fresh install (oldSettings !== null upstream), but the module collection is empty
    // despite formatVersion already being current - the same "corrupted settings" shape
    // migrateLegacySettingsToModules already recovers from today, unrelated to fresh-install
    // seeding (see module-storage-migration spec's recovery scenarios).
    const settings: any = { version: '0.1.0', formatVersion: 'F_2.0', modules: [], debugLogging: false };
    const saveSettings = jest.fn();
    const settingsManager = { getSettings: () => settings, saveSettings };

    await initializeStartupSettings({ isFreshInstall: false, settingsManager, importMetaUrl: 'file:///dist/index.js' });

    expect(seedStarterTrackerModulesMock).not.toHaveBeenCalled();
    expect(settings.modules).toHaveLength(1);
    expect(saveSettings).toHaveBeenCalledTimes(1);
  });

  test('an upgrading install carries the stored systemPrompt.content into the library instead of dropping it', async () => {
    const settings: any = {
      version: '0.1.0',
      formatVersion: 'F_2.0',
      modules: [
        {
          id: 'scene-tracker',
          name: 'Scene Tracker',
          enabled: true,
          order: 0,
          auto: { enabled: false, direction: 'both' },
          systemPrompt: { mode: 'saved', savedName: 'zTracker-SceneTracker-1.0', content: 'existing content' },
          generation: { includeModules: [{ target: 'self', count: 1 }] },
          injection: { includeLastXMessages: 1 },
        },
      ],
      debugLogging: false,
    };
    const settingsManager = { getSettings: () => settings, saveSettings: jest.fn() };

    await initializeStartupSettings({
      isFreshInstall: false,
      settingsManager,
      importMetaUrl: 'file:///dist/index.js',
      readHostPreset: () => undefined,
    });

    expect(seedStarterTrackerModulesMock).not.toHaveBeenCalled();
    // The host preset is gone, so the Module's own stored text is what the library entry keeps.
    expect(Object.values(settings.systemPrompts)).toEqual([{ name: 'zTracker-SceneTracker-1.0', content: 'existing content' }]);
    expect(settings.modules[0].systemPrompt.content).toBe('');
  });

  test('an upgrading install migrates legacy World Info allowlist names once and saves once', async () => {
    const settings: any = {
      version: '0.1.0',
      formatVersion: 'F_2.0',
      modules: [
        {
          id: 'scene-tracker',
          name: 'Scene Tracker',
          enabled: true,
          order: 0,
          auto: { enabled: false, direction: 'both' },
          systemPrompt: { mode: 'profile', savedName: '', content: '' },
          generation: {
            includeModules: [{ target: 'self', count: 1 }],
            worldInfoAllowlistBookNames: ['Lore A'],
            worldInfoAllowlistEntryIds: [1],
          },
          injection: { includeLastXMessages: 1 },
        },
      ],
      debugLogging: false,
    };
    const saveSettings = jest.fn();
    const settingsManager = { getSettings: () => settings, saveSettings };

    await initializeStartupSettings({ isFreshInstall: false, settingsManager, importMetaUrl: 'file:///dist/index.js' });

    expect(settings.modules[0].generation.worldInfoAllowlist).toEqual([{ book: 'Lore A', activeVia: [], entryIds: [], trigger: 'always' }]);
    expect(saveSettings).toHaveBeenCalledTimes(1);

    await initializeStartupSettings({ isFreshInstall: false, settingsManager, importMetaUrl: 'file:///dist/index.js' });
    expect(saveSettings).toHaveBeenCalledTimes(1);
  });

  test('an error while reading settings on an upgrading install propagates to the caller', async () => {
    const settingsManager = {
      getSettings: () => {
        throw new Error('settings read failed');
      },
      saveSettings: jest.fn(),
    };

    await expect(
      initializeStartupSettings({ isFreshInstall: false, settingsManager, importMetaUrl: 'file:///dist/index.js' }),
    ).rejects.toThrow('settings read failed');
  });
});

describe('system prompt library migration at startup', () => {
  const savedModule = (id: string, name: string, savedName: string, content = '', enabled = true) => ({
    id,
    name,
    enabled,
    order: 0,
    auto: { enabled: false, direction: 'both' },
    schema: { preset: 'default', presets: {} },
    prompts: {},
    systemPrompt: { mode: 'saved', savedName, content },
    connection: { source: 'active', profileId: '' },
    generation: { includeModules: [{ target: 'self', count: 1 }], worldInfoAllowlist: [] },
    injection: { includeLastXMessages: 1, transformPreset: 'default' },
  });

  /** Stored settings of an older install, after the host's default merge has already added `systemPrompts`. */
  function makeStored(modules: any[]) {
    return { ...structuredClone(defaultSettings), formatVersion: 'F_2.0', modules } as any;
  }

  async function startup(settings: any, readHostPreset: (name: string) => string | undefined | null = () => undefined) {
    const saveSettings = jest.fn();
    const warn = jest.fn();
    await initializeStartupSettings({
      isFreshInstall: false,
      settingsManager: { getSettings: () => settings, saveSettings },
      importMetaUrl: 'file:///dist/index.js',
      readHostPreset,
      warn,
    });
    return { saveSettings, warn };
  }

  test('a preset edited in SillyTavern migrates with the edited text, untrimmed, and SillyTavern is only read', async () => {
    const settings = makeStored([savedModule('scene', 'Scene Tracker', 'zTracker-SceneTracker-1.1', 'old stored text')]);
    const read = jest.fn((name: string) => (name === 'zTracker-SceneTracker-1.1' ? '  edited in ST \n' : undefined));

    const { warn } = await startup(settings, read);

    expect(settings.systemPrompts).toEqual({ 'ztracker-scenetracker-1-1': { name: 'zTracker-SceneTracker-1.1', content: '  edited in ST \n' } });
    expect(settings.modules[0].systemPrompt).toEqual({ mode: 'library', promptKey: 'ztracker-scenetracker-1-1', savedName: '', content: '' });
    expect(read).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  test('a legacy flat install reaches the library with the host preset text', async () => {
    const settings: any = { ...makeLegacySettings(), trackerSystemPromptMode: 'saved', trackerSystemPromptSavedName: 'Old Preset', systemPrompts: {} };

    await startup(settings, (name) => (name === 'Old Preset' ? 'host text' : undefined));

    expect(Object.values(settings.systemPrompts)).toEqual([{ name: 'Old Preset', content: 'host text' }]);
    expect(settings.modules[0].systemPrompt.mode).toBe('library');
  });

  test('while the host preset manager is not ready the Module stays saved and is converted on a later startup', async () => {
    const settings = makeStored([savedModule('scene', 'Scene Tracker', 'preset', 'stored')]);

    const first = await startup(settings, () => null);
    expect(settings.modules[0].systemPrompt.mode).toBe('saved');
    expect(settings.systemPrompts).toEqual({});
    expect(first.warn).not.toHaveBeenCalled();

    await startup(settings, () => 'edited in ST');
    expect(Object.values(settings.systemPrompts)).toEqual([{ name: 'preset', content: 'edited in ST' }]);
  });

  test('a missing preset falls back to the stored content', async () => {
    const settings = makeStored([savedModule('scene', 'Scene Tracker', 'gone', 'stored text')]);

    await startup(settings);

    expect(Object.values(settings.systemPrompts)).toEqual([{ name: 'gone', content: 'stored text' }]);
  });

  test('nothing to recover creates separate empty entries and exactly one toast naming the Modules', async () => {
    const settings = makeStored([savedModule('a', 'Plot Log', 'same-name'), savedModule('b', 'Plot Steer', 'same-name')]);

    const { warn } = await startup(settings);

    expect(Object.keys(settings.systemPrompts)).toHaveLength(2);
    expect(settings.modules[0].systemPrompt.promptKey).not.toBe(settings.modules[1].systemPrompt.promptKey);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toEqual(expect.stringContaining('Plot Log, Plot Steer'));
  });

  test('a disabled Module is migrated too', async () => {
    const settings = makeStored([savedModule('off', 'Off', 'preset', '', false)]);

    await startup(settings, () => 'text');

    expect(settings.modules[0].systemPrompt.mode).toBe('library');
    expect(Object.values(settings.systemPrompts)).toEqual([{ name: 'preset', content: 'text' }]);
  });

  test('runs once per Module, and again for a Module re-pointed at a saved prompt after a rollback', async () => {
    const settings = makeStored([savedModule('scene', 'Scene Tracker', 'preset')]);
    const { saveSettings } = await startup(settings, () => 'text');
    expect(saveSettings).toHaveBeenCalledTimes(1);

    const second = await startup(settings, () => 'changed');
    expect(second.saveSettings).not.toHaveBeenCalled();
    expect(Object.values(settings.systemPrompts)).toEqual([{ name: 'preset', content: 'text' }]);

    // A rollback to an older zTracker re-selected a saved prompt; upgrading again converts it again.
    settings.modules[0].systemPrompt = { mode: 'saved', savedName: 'preset', content: '' };
    await startup(settings, () => 'edited after rollback');
    expect(Object.values(settings.systemPrompts)).toHaveLength(2);
    expect(settings.modules[0].systemPrompt.mode).toBe('library');
  });
});
