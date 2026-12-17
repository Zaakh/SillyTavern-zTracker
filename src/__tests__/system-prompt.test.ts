import { jest } from '@jest/globals';
import { AutoModeOptions } from 'sillytavern-utils-lib/types/translate';
import {
  getCurrentGlobalSystemPromptName,
  insertSystemPromptMessage,
  listSystemPromptPresetNames,
  readSystemPromptPresetRaw,
  resolveLibrarySystemPrompt,
  resolveTrackerSystemPromptName,
} from '../system-prompt.js';
import {
  LEGACY_PROMPT_TOON,
  LEGACY_PROMPT_XML,
  PLACEHOLDER_PROMPT_TOON,
  PREVIOUS_DEFAULT_PROMPT_TOON,
  PLACEHOLDER_PROMPT_XML,
  PREVIOUS_DEFAULT_PROMPT_XML,
  migrateCorruptedSchemaPresetRequiredMetadata,
  migrateLegacyAutoMode,
  migrateLegacyPromptTemplates,
} from '../config.js';

describe('system prompt helpers', () => {
  test('lists preset names from array-based preset list', () => {
    const names = listSystemPromptPresetNames({
      getPresetManager: () => ({
        getPresetList: () => ({
          presets: [],
          preset_names: ['Default', 'zTracker'],
        }),
        getCompletionPresetByName: () => undefined,
      }),
    });

    expect(names).toEqual(['Default', 'zTracker']);
  });

  test('lists preset names from object-based preset list', () => {
    const names = listSystemPromptPresetNames({
      getPresetManager: () => ({
        getPresetList: () => ({
          presets: [],
          preset_names: { Default: 0, zTracker: 1 },
        }),
        getCompletionPresetByName: () => undefined,
      }),
    });

    expect(names).toEqual(['Default', 'zTracker']);
  });

  test('prefers getAllPresets when available', () => {
    const names = listSystemPromptPresetNames({
      getPresetManager: () => ({
        getAllPresets: () => ['Default', 'zTracker'],
        getPresetList: () => ({
          presets: [],
          preset_names: [],
        }),
        getCompletionPresetByName: () => undefined,
      }),
    });

    expect(names).toEqual(['Default', 'zTracker']);
  });

  test('reads a host preset exactly as stored (untrimmed) for the migration', () => {
    const context = {
      getPresetManager: () => ({
        getAllPresets: () => ['zTracker'],
        getCompletionPresetByName: (name?: string) =>
          name === 'zTracker' ? { name: 'zTracker', content: '  extracted prompt  \n' } : undefined,
        getPresetList: () => ({ presets: [], preset_names: [] }),
      }),
    };

    expect(readSystemPromptPresetRaw('zTracker', context)).toBe('  extracted prompt  \n');
    expect(readSystemPromptPresetRaw('missing', context)).toBeUndefined();
  });

  test('warns once and returns null (not ready) when the preset manager lists no presets', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const context = {
      getPresetManager: () => ({ getPresetList: () => ({ presets: [], preset_names: [] }), getCompletionPresetByName: () => undefined }),
    };

    expect(readSystemPromptPresetRaw('a', context)).toBeNull();
    expect(readSystemPromptPresetRaw('b', context)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  test('reads the current global system prompt name from power user settings', () => {
    expect(
      getCurrentGlobalSystemPromptName({
        getPresetManager: () => ({
          getPresetList: () => ({ presets: [], preset_names: [] }),
        }),
        powerUserSettings: {
          sysprompt: {
            name: '  Neutral - Chat  ',
          },
        },
      }),
    ).toBe('Neutral - Chat');
  });

  test('resolves the active global system prompt in profile mode', () => {
    expect(
      resolveTrackerSystemPromptName(
        {
          trackerSystemPromptMode: 'profile',
        },
        {
          getPresetManager: () => ({
            getPresetList: () => ({ presets: [], preset_names: [] }),
          }),
          powerUserSettings: {
            sysprompt: {
              name: 'Active Prompt',
            },
          },
        },
      ),
    ).toBe('Active Prompt');
  });

  test('selected mode reads only the profile system prompt, never the profile preset', () => {
    const context = {
      getPresetManager: () => ({ getPresetList: () => ({ presets: [], preset_names: [] }) }),
      powerUserSettings: { sysprompt: { name: 'Active Prompt' } },
    };
    const settings = { trackerSystemPromptMode: 'selected' as const };

    expect(resolveTrackerSystemPromptName(settings, context, { sysprompt: 'Profile Prompt' })).toBe('Profile Prompt');
    // A profile without a recorded system prompt falls back to the active one, even if it has a preset.
    expect(resolveTrackerSystemPromptName(settings, context, { sysprompt: '  ', preset: 'Profile Preset' } as any)).toBe('Active Prompt');
  });

  test('library mode names no host preset, not even the active global one', () => {
    expect(
      resolveTrackerSystemPromptName(
        { trackerSystemPromptMode: 'library' },
        {
          getPresetManager: () => ({ getPresetList: () => ({ presets: [], preset_names: [] }) }),
          powerUserSettings: { sysprompt: { name: 'Active Prompt' } },
        },
      ),
    ).toBeUndefined();
  });

  describe('resolveLibrarySystemPrompt', () => {
    const base = { trackerSystemPromptMode: 'library' as const, systemPrompts: { scene: { name: 'Scene', content: 'extract scene' } } };

    test('returns the selected entry with its untouched text', () => {
      expect(resolveLibrarySystemPrompt({ ...base, trackerSystemPromptKey: 'scene' })).toEqual({
        key: 'scene',
        name: 'Scene',
        content: 'extract scene',
      });
    });

    test('is a no-op outside library mode', () => {
      expect(resolveLibrarySystemPrompt({ ...base, trackerSystemPromptMode: 'profile', trackerSystemPromptKey: '' })).toBeUndefined();
    });

    test('throws pointing at zTracker settings for no selection, an unknown key or empty text', () => {
      expect(() => resolveLibrarySystemPrompt({ ...base, trackerSystemPromptKey: '' })).toThrow(/zTracker library.*zTracker settings/);
      expect(() => resolveLibrarySystemPrompt({ ...base, trackerSystemPromptKey: 'gone' })).toThrow(/zTracker settings/);
      expect(() =>
        resolveLibrarySystemPrompt({ ...base, trackerSystemPromptKey: 'blank', systemPrompts: { blank: { name: 'Blank', content: '  \n' } } }),
      ).toThrow(/"Blank" is empty/);
    });
  });

  test('inserts a tracker system prompt after existing leading system messages', () => {
    const result = insertSystemPromptMessage(
      [
        { role: 'system', content: 'existing system' },
        { role: 'user', content: 'hello' },
      ],
      'library tracker prompt',
    );

    expect(result).toEqual([
      { role: 'system', content: 'existing system' },
      { role: 'system', content: 'library tracker prompt' },
      { role: 'user', content: 'hello' },
    ]);
  });

  test('migrates legacy XML and TOON prompt templates without touching customized values', () => {
    const legacySettings = {
      promptXml: LEGACY_PROMPT_XML,
      promptToon: LEGACY_PROMPT_TOON,
    };

    expect(migrateLegacyPromptTemplates(legacySettings)).toBe(true);
    expect(legacySettings.promptXml).toBe(PLACEHOLDER_PROMPT_XML);
    expect(legacySettings.promptToon).toBe(PLACEHOLDER_PROMPT_TOON);

    const customizedSettings = {
      promptXml: `${LEGACY_PROMPT_XML}\ncustomized`,
      promptToon: `${LEGACY_PROMPT_TOON}\ncustomized`,
    };

    expect(migrateLegacyPromptTemplates(customizedSettings)).toBe(false);
    expect(customizedSettings.promptXml).toContain('customized');
    expect(customizedSettings.promptToon).toContain('customized');
  });

  test('migrates the previous XML schema-wrapper prompt to the current default', () => {
    const settings = {
      promptXml: PREVIOUS_DEFAULT_PROMPT_XML,
      promptToon: PLACEHOLDER_PROMPT_TOON,
    };

    expect(migrateLegacyPromptTemplates(settings)).toBe(true);
    expect(settings.promptXml).toBe(PLACEHOLDER_PROMPT_XML);
    expect(settings.promptToon).toBe(PLACEHOLDER_PROMPT_TOON);
  });

  test('migrates the previous TOON prompt to the stronger current default', () => {
    const settings = {
      promptXml: PLACEHOLDER_PROMPT_XML,
      promptToon: PREVIOUS_DEFAULT_PROMPT_TOON,
    };

    expect(migrateLegacyPromptTemplates(settings)).toBe(true);
    expect(settings.promptXml).toBe(PLACEHOLDER_PROMPT_XML);
    expect(settings.promptToon).toBe(PLACEHOLDER_PROMPT_TOON);
  });

  test('migrates the legacy input auto-mode value to the canonical enum value', () => {
    const settings = {
      autoMode: 'input',
    } as { autoMode: string };

    expect(migrateLegacyAutoMode(settings as any)).toBe(true);
    expect(settings.autoMode).toBe(AutoModeOptions.INPUT);
    expect(migrateLegacyAutoMode(settings as any)).toBe(false);
  });

  test('repairs corrupted schema presets that stored required arrays under properties.required', () => {
    const settings = {
      schemaPresets: {
        default: {
          name: 'Default',
          value: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              required: ['title'],
            },
            required: [],
          },
          html: '<div></div>',
        },
      },
    } as any;

    expect(migrateCorruptedSchemaPresetRequiredMetadata(settings)).toBe(true);
    expect(settings.schemaPresets.default.value.required).toEqual(['title']);
    expect(settings.schemaPresets.default.value.properties.required).toBeUndefined();
    expect(migrateCorruptedSchemaPresetRequiredMetadata(settings)).toBe(false);
  });

  test('ships a lean TOON prompt that relies on the example instead of verbose syntax prose', () => {
    expect(PLACEHOLDER_PROMPT_TOON).toContain('Return exactly one ```toon code block and nothing else.');
    expect(PLACEHOLDER_PROMPT_TOON).toContain('Keep every array count accurate: each `[N]` must match the number of items or rows.');
    expect(PLACEHOLDER_PROMPT_TOON).toContain('Do not add wrapper keys unless the schema requires them.');
    expect(PLACEHOLDER_PROMPT_TOON).not.toContain('For arrays of scalars, use the `fieldName[count\t]: item1\titem2` layout shown in the example.');
  });
});
