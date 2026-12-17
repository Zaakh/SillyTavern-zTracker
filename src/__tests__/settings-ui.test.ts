/**
 * @jest-environment jsdom
 */

import { jest } from '@jest/globals';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { shouldSyncSchemaDraftFromSettings } from '../test-utils/schema-sync-test-mock.js';

let mockSettings: any = createMockSettings();
const saveSettingsMock = jest.fn();
const stEchoMock = jest.fn();
const createObjectUrlMock = jest.fn(() => 'blob:module');
const revokeObjectUrlMock = jest.fn();
const readTextFileViaPickerMock = jest.fn<() => Promise<string | null>>();
let sillyTavernContext: any;
const profileSelectMock = jest.fn(({ initialSelectedProfileId }: { initialSelectedProfileId?: string }) =>
  React.createElement('div', { 'data-testid': 'profile-select' }, initialSelectedProfileId ?? 'none'),
);

const presetSelectMock = jest.fn(
  ({
    label,
    value,
    items,
    onChange,
  }: {
    label: string;
    value?: string;
    items: Array<{ value: string; label: string }>;
    onChange?: (value?: string) => void;
  }) =>
    React.createElement(
      'label',
      null,
      label,
      React.createElement(
        'select',
        {
          'data-testid': `preset-select-${label}`,
          value: value ?? '',
          onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange?.(event.target.value),
        },
        items.map((item) => React.createElement('option', { key: item.value, value: item.value }, item.label)),
      ),
    ),
);

const buttonMock = jest.fn(({ children, className, ...props }: any) =>  React.createElement('button', { type: 'button', ...props, className: ['menu_button', 'interactable', className].filter(Boolean).join(' ') }, children),);

const textareaMock = jest.fn(
  ({
    value,
    onChange,
    className,
  }: {
    value?: string;
    onChange?: (event: React.ChangeEvent<HTMLTextAreaElement>) => void;
    className?: string;
  }) =>
    React.createElement('textarea', {
      value: value ?? '',
      className,
      onChange,
    }),
);

const reconcilePresetItemsMock = jest.fn(
  (currentPresets: Record<string, any> | undefined, activeKey: string | undefined, newItems: Array<{ value: string; label: string }>) => {
    const presets = currentPresets ?? {};
    const currentKey = activeKey ?? 'default';
    const fallbackPreset = presets[currentKey] ?? presets.default ?? Object.values(presets)[0];
    const nextPresets: Record<string, any> = {};

    newItems.forEach((item) => {
      const sourcePreset = presets[item.value] ?? fallbackPreset;
      if (!sourcePreset) {
        return;
      }

      nextPresets[item.value] = JSON.parse(JSON.stringify(sourcePreset));
      nextPresets[item.value].name = item.label;
    });

    const fallbackKey = nextPresets.default ? 'default' : newItems[0]?.value ?? 'default';
    const nextActiveKey = nextPresets[currentKey] ? currentKey : fallbackKey;

    return {
      activeKey: nextActiveKey,
      preservesActiveDrafts: nextActiveKey === currentKey,
      presets: nextPresets,
    };
  },
);

const validateSchemaDraftMock = jest.fn((schemaText: string) => {
  try {
    const parsedValue = JSON.parse(schemaText);
    if (typeof parsedValue !== 'object' || parsedValue === null || Array.isArray(parsedValue)) {
      return { isValid: false, errorMessage: 'Schema JSON must be a top-level object.' };
    }

    return { isValid: true, errorMessage: '' };
  } catch (error) {
    return {
      isValid: false,
      errorMessage: error instanceof Error ? error.message : 'Invalid JSON.',
    };
  }
});

const validateSchemaHtmlDraftMock = jest.fn((schemaHtmlText: string) => {
  if (schemaHtmlText.includes('INVALID_HANDLEBARS')) {
    return { isValid: false, errorMessage: 'Invalid Handlebars template.' };
  }

  return { isValid: true, errorMessage: '' };
});

const getSchemaDraftStateMock = jest.fn(({ currentText, persistedText }: { currentText: string; persistedText: string }) => {
  const validation = validateSchemaDraftMock(currentText);
  const isDirty = currentText !== persistedText;
  return {
    ...validation,
    isDirty,
    canSave: isDirty && validation.isValid,
  };
});

const getSchemaHtmlDraftStateMock = jest.fn(({ currentText, persistedText }: { currentText: string; persistedText: string }) => {
  const validation = validateSchemaHtmlDraftMock(currentText);
  const isDirty = currentText !== persistedText;
  return {
    ...validation,
    isDirty,
    canSave: isDirty && validation.isValid,
  };
});

const validateSchemaPresetDraftPairMock = jest.fn(({ schemaText, schemaHtmlText }: { schemaText: string; schemaHtmlText: string }) => {
  const schemaValidation = validateSchemaDraftMock(schemaText);
  if (!schemaValidation.isValid) {
    return schemaValidation;
  }

  const htmlValidation = validateSchemaHtmlDraftMock(schemaHtmlText);
  if (!htmlValidation.isValid) {
    return htmlValidation;
  }

  return { isValid: true, errorMessage: '' };
});

const resolvePresetSelectionMock = jest.fn((presets: Record<string, any> | undefined, newValue?: string) => {
  const key = newValue ?? 'default';
  const preset = presets?.[key];
  if (!preset) {
    return undefined;
  }

  return {
    key,
    preset,
  };
});

class MockExtensionSettingsManager {
  getSettings() {
    return mockSettings;
  }

  saveSettings() {
    saveSettingsMock();
  }
}

function createMockSettings() {
  return {
    version: '0.1.0',
    formatVersion: 'F_1.0',
    connectionSource: 'active',
    profileId: 'profile-1',
    trackerSystemPromptMode: 'profile',
    trackerSystemPromptKey: '',
    systemPrompts: {},
    maxResponseToken: 512,
    autoMode: 'none',
    sequentialPartGeneration: false,
    schemaPreset: 'default',
    schemaPresets: {
      default: {
        name: 'Default',
        value: { type: 'object', properties: {}, required: [] },
        html: '<div></div>',
      },
    },
    prompt: 'Generate tracker JSON',
    promptJson: '',
    promptXml: '',
    promptToon: '',
    skipFirstXMessages: 0,
    includeLastXMessages: 0,
    skipCharacterCardInTrackerGeneration: false,
    trackerGenerationConversationRoleMode: 'preserve',
    includeLastXZTrackerMessages: 0,
    embedZTrackerRole: 'user',
    embedZTrackerAsCharacter: false,
    embedZTrackerSnapshotHeader: 'Tracker:',
    embedZTrackerSnapshotTransformPreset: 'default',
    embedZTrackerSnapshotTransformPresets: {},
    transformPresets: {
      default: { name: 'Default (JSON)', input: 'pretty_json', pattern: '', flags: 'g', replacement: '', codeFenceLang: 'json', wrapInCodeFence: true },
    },
    promptEngineeringMode: 'native',
    debugLogging: false,
    trackerWorldInfoPolicyMode: 'include_all',
    trackerWorldInfoAllowlist: [],
  };
}

function createMockModule(overrides: Record<string, any> = {}) {
  return {
    id: overrides.id ?? 'default',
    name: overrides.name ?? 'Default',
    enabled: overrides.enabled ?? true,
    order: overrides.order ?? 0,
    auto: { enabled: overrides.auto?.enabled ?? false, direction: overrides.auto?.direction ?? 'both' },
    schema: {
      preset: overrides.schema?.preset ?? 'default',
      presets: overrides.schema?.presets ?? {
        default: {
          name: 'Default',
          value: { type: 'object', properties: {}, required: [] },
          html: '<div></div>',
        },
      },
    },
    prompts: {
      prompt: overrides.prompts?.prompt ?? 'Generate tracker JSON',
      promptEngineeringMode: overrides.prompts?.promptEngineeringMode ?? 'native',
      promptJson: overrides.prompts?.promptJson ?? '',
      promptXml: overrides.prompts?.promptXml ?? '',
      promptToon: overrides.prompts?.promptToon ?? '',
    },
    systemPrompt: {
      mode: overrides.systemPrompt?.mode ?? 'profile',
      savedName: overrides.systemPrompt?.savedName ?? '',
      content: overrides.systemPrompt?.content ?? '',
    },
    connection: {
      source: overrides.connection?.source ?? 'active',
      profileId: overrides.connection?.profileId ?? 'profile-1',
    },
    generation: {
      mode: overrides.generation?.mode ?? 'full',
      maxResponseToken: overrides.generation?.maxResponseToken ?? 512,
      skipFirstXMessages: overrides.generation?.skipFirstXMessages ?? 0,
      includeLastXMessages: overrides.generation?.includeLastXMessages ?? 0,
      skipCharacterCardInTrackerGeneration: overrides.generation?.skipCharacterCardInTrackerGeneration ?? false,
      conversationRoleMode: overrides.generation?.conversationRoleMode ?? 'preserve',
      worldInfoPolicyMode: overrides.generation?.worldInfoPolicyMode ?? 'include_all',
      worldInfoAllowlist: overrides.generation?.worldInfoAllowlist ?? [],
      includeModules: overrides.generation?.includeModules ?? [{ target: 'self', count: 1 }],
    },
    injection: {
      includeLastXMessages: overrides.injection?.includeLastXMessages ?? 0,
      embedRole: overrides.injection?.embedRole ?? 'user',
      embedAsCharacter: overrides.injection?.embedAsCharacter ?? false,
      snapshotHeader: overrides.injection?.snapshotHeader ?? 'Tracker:',
      transformPreset: overrides.injection?.transformPreset ?? 'default',
    },
  };
}

function seedModuleSettings() {
  mockSettings.modules = [
    createMockModule({ id: 'default', name: 'Default', order: 0, connection: { source: 'active', profileId: 'profile-1' } }),
    createMockModule({ id: 'agenda', name: 'Agenda', order: 1, connection: { source: 'active', profileId: 'profile-2' } }),
  ];
  return mockSettings.modules;
}

function syncDefaultModuleSchemaFromFlatSettings() {
  const modules = mockSettings.modules ?? seedModuleSettings();
  modules[0].schema.preset = mockSettings.schemaPreset;
  modules[0].schema.presets = mockSettings.schemaPresets;
}

jest.unstable_mockModule('sillytavern-utils-lib', () => ({
  ExtensionSettingsManager: MockExtensionSettingsManager,
}));

jest.unstable_mockModule('sillytavern-utils-lib/config', () => ({
  st_echo: stEchoMock,
}));

jest.unstable_mockModule('../file-picker.js', () => ({
  readTextFileViaPicker: readTextFileViaPickerMock,
}));

jest.unstable_mockModule('sillytavern-utils-lib/components/react', () => ({
  STConnectionProfileSelect: profileSelectMock,
  STPresetSelect: presetSelectMock,
  STButton: buttonMock,
  STTextarea: textareaMock,
  PresetItem: class PresetItemMock {},
}));

const readSystemPromptPresetRawMock = jest.fn<(name: string) => string | undefined>(() => undefined);

jest.unstable_mockModule('../system-prompt.js', () => ({
  readSystemPromptPresetRaw: readSystemPromptPresetRawMock,
}));

jest.unstable_mockModule('../components/settings/preset-state.js', () => ({
  reconcilePresetItems: reconcilePresetItemsMock,
  resolvePresetSelection: resolvePresetSelectionMock,
}));

// shouldSyncSchemaDraftFromSettings mirrors the real shouldSyncSchema*FromSettings logic so Settings.tsx's
// Module/preset-switch resync effect is exercised for real in this suite; see schema-sync-test-mock.ts for
// why it's a maintained mirror rather than an import, and schema-editor-state.test.ts for the drift check.
jest.unstable_mockModule('../components/settings/schema-editor-state.js', () => ({
  formatSchemaHtml: jest.fn((schema?: { html?: string }) => schema?.html ?? ''),
  formatSchemaText: jest.fn((schema?: { value?: unknown }) => (schema ? JSON.stringify(schema.value, null, 2) : '')),
  getSchemaDialectFindings: jest.fn(() => []),
  getSchemaDraftState: getSchemaDraftStateMock,
  getSchemaHtmlDraftState: getSchemaHtmlDraftStateMock,
  shouldSyncSchemaHtmlFromSettings: jest.fn(shouldSyncSchemaDraftFromSettings),
  shouldSyncSchemaTextFromSettings: jest.fn(shouldSyncSchemaDraftFromSettings),
  validateSchemaDraft: validateSchemaDraftMock,
  validateSchemaHtmlDraft: validateSchemaHtmlDraftMock,
  validateSchemaPresetDraftPair: validateSchemaPresetDraftPairMock,
}));

jest.unstable_mockModule('../components/settings/SettingsSectionDrawer.js', () => ({
  SettingsSectionDrawer: ({ children }: { children: React.ReactNode }) => React.createElement('div', null, children),
}));

jest.unstable_mockModule('../components/settings/TrackerGenerationSection.js', () => ({
  TrackerGenerationSection: ({
    settings,
    schemaPresetItems,
    currentChatSchemaPresetAvailable,
    schemaText,
    schemaHtmlText,
    handleSchemaPresetChange,
    handleSchemaValueChange,
    handleSchemaHtmlChange,
    saveSchemaValue,
    saveSchemaHtmlValue,
    schemaTextCanSave,
    schemaHtmlTextCanSave,
    currentChatSchemaPresetKey,
    currentChatSchemaPresetLabel,
    currentChatSchemaPresetStoredKey,
    currentChatSchemaPresetUsesDefault,
    currentChatSchemaPresetHasStoredValue,
    currentChatSchemaPresetHasValidStoredValue,
    handleSchemaPresetRename,
    handleCurrentChatSchemaPresetChange,
    handleSchemaPresetsListChange,
    updateAndRefresh,
    canGenerateSchemaHtml,
    generateSchemaHtmlFromSchema,
  }: {
    settings: { schemaPreset: string; connectionSource?: string };
    updateAndRefresh: (updater: (settings: any) => void) => void;
    schemaPresetItems: Array<{ value: string; label: string }>;
    currentChatSchemaPresetAvailable: boolean;
    schemaText: string;
    schemaHtmlText: string;
    handleSchemaPresetChange: (value?: string) => void;
    handleSchemaValueChange: (value: string) => void;
    handleSchemaHtmlChange: (value: string) => void;
    saveSchemaValue: () => void;
    saveSchemaHtmlValue: () => void;
    schemaTextCanSave: boolean;
    schemaHtmlTextCanSave: boolean;
    currentChatSchemaPresetKey?: string;
    currentChatSchemaPresetLabel?: string;
    currentChatSchemaPresetStoredKey?: string;
    currentChatSchemaPresetUsesDefault: boolean;
    currentChatSchemaPresetHasStoredValue: boolean;
    currentChatSchemaPresetHasValidStoredValue: boolean;
    handleSchemaPresetRename: (currentKey: string, newValue: string) => void;
    handleCurrentChatSchemaPresetChange: (value?: string) => void;
    handleSchemaPresetsListChange: (newItems: Array<{ value: string; label: string }>) => void;
    canGenerateSchemaHtml: boolean;
    generateSchemaHtmlFromSchema: () => void;
  }) =>
    React.createElement(
      'div',
      null,
      React.createElement('div', null, 'Default Schema Preset'),
      React.createElement('div', { 'data-testid': 'generation-section-connection-source' }, settings.connectionSource ?? ''),
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'set-section-connection-saved',
          onClick: () => updateAndRefresh((currentSettings) => {
            currentSettings.connectionSource = 'saved';
          }),
        },
        'set section connection saved',
      ),
      React.createElement(
        'label',
        null,
        'Default Schema Preset',
        React.createElement(
          'select',
          {
            'data-testid': 'preset-select-Default Schema Preset',
            value: settings.schemaPreset,
            onChange: (event: React.ChangeEvent<HTMLSelectElement>) => handleSchemaPresetChange(event.target.value),
          },
          schemaPresetItems.map((item) => React.createElement('option', { key: item.value, value: item.value }, item.label)),
        ),
      ),
      currentChatSchemaPresetAvailable
        ? React.createElement(
            React.Fragment,
            null,
            React.createElement('div', null, 'Current Chat Schema Preset'),
            React.createElement(
              'label',
              null,
              'Current Chat Schema Preset',
              React.createElement(
                'select',
                {
                  'data-testid': 'preset-select-Current Chat Schema Preset',
                  value: currentChatSchemaPresetKey ?? '',
                  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => handleCurrentChatSchemaPresetChange(event.target.value),
                },
                schemaPresetItems.map((item) => React.createElement('option', { key: item.value, value: item.value }, item.label)),
              ),
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                'data-testid': 'delete-custom-preset',
                onClick: () => handleSchemaPresetsListChange([{ value: 'default', label: 'Default' }]),
              },
              'delete custom preset',
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                'data-testid': 'rename-custom-preset',
                onClick: () => handleSchemaPresetRename('custom', 'renamed-custom'),
              },
              'rename custom preset',
            ),
          )
        : null,
      React.createElement('textarea', {
        'data-testid': 'schema-json-textarea',
        value: schemaText,
        onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => handleSchemaValueChange(event.target.value),
      }),
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'set-schema-json-location',
          onClick: () => handleSchemaValueChange(JSON.stringify({ type: 'object', properties: { location: { type: 'string' } }, required: ['location'] }, null, 2)),
        },
        'set schema json location',
      ),
      React.createElement('button', { type: 'button', disabled: !schemaTextCanSave, 'data-testid': 'save-schema-json', onClick: () => saveSchemaValue() }, 'save schema json'),
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'set-schema-json-invalid',
          onClick: () => handleSchemaValueChange('{invalid'),
        },
        'set schema json invalid',
      ),
      React.createElement(
        'button',
        {
          type: 'button',
          disabled: !canGenerateSchemaHtml,
          'data-testid': 'generate-schema-html',
          onClick: () => generateSchemaHtmlFromSchema(),
        },
        'generate schema html',
      ),
      React.createElement('textarea', {
        'data-testid': 'schema-html-textarea',
        value: schemaHtmlText,
        onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => handleSchemaHtmlChange(event.target.value),
      }),
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'set-schema-html-invalid',
          onClick: () => handleSchemaHtmlChange('INVALID_HANDLEBARS'),
        },
        'set schema html invalid',
      ),
      React.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'set-schema-html-updated',
          onClick: () => handleSchemaHtmlChange('<div>updated default</div>'),
        },
        'set schema html updated',
      ),
      React.createElement('button', { type: 'button', disabled: !schemaHtmlTextCanSave, 'data-testid': 'save-schema-html', onClick: () => saveSchemaHtmlValue() }, 'save schema html'),
    ),
}));

jest.unstable_mockModule('../components/settings/TrackerInjectionSection.js', () => ({
  TrackerInjectionSection: () => React.createElement('div', null, 'injection'),
}));

jest.unstable_mockModule('../components/settings/DiagnosticsSection.js', () => ({
  DiagnosticsSection: () => React.createElement('div', null, 'diagnostics'),
}));

const { ZTrackerSettings } = await import('../components/Settings.js');

describe('zTracker settings connection source UI', () => {
  let root: Root | undefined;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    mockSettings = createMockSettings();
    saveSettingsMock.mockReset();
    stEchoMock.mockReset();
    profileSelectMock.mockClear();
    presetSelectMock.mockClear();
    buttonMock.mockClear();
    textareaMock.mockClear();
    reconcilePresetItemsMock.mockClear();
    resolvePresetSelectionMock.mockClear();
    validateSchemaDraftMock.mockClear();
    validateSchemaHtmlDraftMock.mockClear();
    getSchemaDraftStateMock.mockClear();
    getSchemaHtmlDraftStateMock.mockClear();
    validateSchemaPresetDraftPairMock.mockClear();
    readTextFileViaPickerMock.mockReset();
    readTextFileViaPickerMock.mockResolvedValue(null);
    readSystemPromptPresetRawMock.mockReset().mockReturnValue(undefined);
    document.body.innerHTML = '<div id="root"></div>';
    sillyTavernContext = {
      chatMetadata: { zTracker: { schemaKey: 'default' } },
      chat: [],
      saveChat: jest.fn(),
      saveMetadataDebounced: jest.fn(),
      Popup: { show: { confirm: jest.fn(), input: jest.fn() } },
    };
    (globalThis as any).SillyTavern = {
      getContext: () => sillyTavernContext,
    };
    seedModuleSettings();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectUrlMock });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectUrlMock });
    createObjectUrlMock.mockClear();
    revokeObjectUrlMock.mockClear();
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    root = undefined;
  });

  function renderSettings() {
    const container = document.getElementById('root');
    if (!container) {
      throw new Error('Missing root container');
    }

    root = createRoot(container);
    act(() => {
      // No suite in this file exercises JSON prompt-engineering mode, so a no-op stub is enough
      // to satisfy the required prop without needing real grammar-test behavior here.
      root?.render(React.createElement(ZTrackerSettings, { testGrammarSchemaEnforcement: jest.fn<() => Promise<{ supported: boolean; message: string }>>(), requestWithActiveConnection: jest.fn<() => Promise<string>>(), getActiveConnectionLabel: () => "the active connection" }));
    });
    return container;
  }

  function seedSchemaPresetSwitchSettings() {
    mockSettings.schemaPresets = {
      default: {
        name: 'Default',
        value: { type: 'object', properties: { scene: { type: 'string' } }, required: ['scene'] },
        html: '<div>default</div>',
      },
      alternate: {
        name: 'Alternate',
        value: { type: 'object', properties: { weather: { type: 'string' } }, required: ['weather'] },
        html: '<div>alternate</div>',
      },
    };
    syncDefaultModuleSchemaFromFlatSettings();
  }

  // Saves after editing one or both drafts, round-trips through a preset switch, and returns what the
  // module actually persisted (D11 + combined pair save, openspec: add-schema-dialect-lint).
  async function saveAndReloadSchemaDrafts(edit: 'json' | 'html' | 'both', saveButtonTestId: 'save-schema-json' | 'save-schema-html') {
    const container = renderSettings();
    const defaultPresetSelect = container.querySelector('[data-testid="preset-select-Default Schema Preset"]');
    const setSchemaJsonButton = container.querySelector('[data-testid="set-schema-json-location"]');
    const setSchemaHtmlButton = container.querySelector('[data-testid="set-schema-html-updated"]');
    const saveSchemaButton = container.querySelector(`[data-testid="${saveButtonTestId}"]`);

    if (!(defaultPresetSelect instanceof HTMLSelectElement)) {
      throw new Error('Default schema preset select not found');
    }
    if (!(setSchemaJsonButton instanceof HTMLButtonElement)) {
      throw new Error('Set schema JSON button not found');
    }
    if (!(setSchemaHtmlButton instanceof HTMLButtonElement)) {
      throw new Error('Set schema HTML button not found');
    }
    if (!(saveSchemaButton instanceof HTMLButtonElement)) {
      throw new Error('Schema save button not found');
    }

    await act(async () => {
      if (edit !== 'html') setSchemaJsonButton.click();
      if (edit !== 'json') setSchemaHtmlButton.click();
      await Promise.resolve();
    });

    await act(async () => {
      saveSchemaButton.click();
      await Promise.resolve();
    });

    await act(async () => {
      defaultPresetSelect.value = 'alternate';
      defaultPresetSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    await act(async () => {
      defaultPresetSelect.value = 'default';
      defaultPresetSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    const rerenderedSchemaJsonTextarea = container.querySelector('[data-testid="schema-json-textarea"]');
    const rerenderedSchemaHtmlTextarea = container.querySelector('[data-testid="schema-html-textarea"]');

    if (!(rerenderedSchemaJsonTextarea instanceof HTMLTextAreaElement)) {
      throw new Error('Schema JSON textarea not found after preset switching');
    }
    if (!(rerenderedSchemaHtmlTextarea instanceof HTMLTextAreaElement)) {
      throw new Error('Schema HTML textarea not found after preset switching');
    }

    return { json: rerenderedSchemaJsonTextarea.value, html: rerenderedSchemaHtmlTextarea.value };
  }

  test('Module State selector writes enabled/auto flags, explains Off, and replaces both checkboxes', () => {
    const container = renderSettings();
    const select = container.querySelector('select[title^="Off:"]') as HTMLSelectElement | null;
    if (!select) throw new Error('Module State select not found');
    const module = () => mockSettings.modules[0];

    expect(select.value).toBe('manual');
    expect(container.textContent).not.toContain('Auto Mode Enabled');
    expect(container.textContent).not.toContain('Module Enabled');
    expect(select.title).toContain('saved tracker blocks stay visible');

    for (const [value, enabled, auto] of [['manual', true, false], ['off', false, false], ['auto', true, true]] as const) {
      act(() => {
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect([module().enabled, module().auto.enabled]).toEqual([enabled, auto]);
    }

    const badge = container.querySelector('.ztracker-module-row .ztracker-module-badge');
    expect(badge?.textContent).toBe('Auto');
  });

  test('Module list labels Off and Manual Modules and numbers rows by position', () => {
    seedModuleSettings();
    mockSettings.modules[0].enabled = false;
    mockSettings.modules[0].auto.enabled = true;
    mockSettings.modules[1].auto.enabled = false;
    const container = renderSettings();

    const labels = Array.from(container.querySelectorAll('.ztracker-module-row .ztracker-module-badge')).map((b) => b.textContent);
    expect(labels).toEqual(['Off', 'Manual']);
expect(Array.from(container.querySelectorAll('.ztracker-module-row-position')).map((p) => p.textContent)).toEqual(['1.', '2.']);
  });

  test('hides the saved profile picker in active connection mode', () => {
    const container = renderSettings();

    expect(container.textContent).toContain('zTracker follows the live SillyTavern connection currently in use');
    expect(container.querySelector('[data-testid="profile-select"]')).toBeNull();
  });

  test('shows the saved profile picker after switching to saved connection mode', () => {
    const container = renderSettings();
    const select = container.querySelector('select[title^="Choose whether zTracker uses"]');
    if (!(select instanceof HTMLSelectElement)) {
      throw new Error('Connection source select not found');
    }

    act(() => {
      select.value = 'saved';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(mockSettings.modules[0].connection.source).toBe('saved');
    expect(saveSettingsMock).toHaveBeenCalled();
    expect(container.querySelector('[data-testid="profile-select"]')).not.toBeNull();
  });

  test('shows separate default and current chat schema preset selectors', () => {
    const container = renderSettings();

    expect(container.textContent).toContain('Default Schema Preset');
    expect(container.textContent).toContain('Current Chat Schema Preset');
  });

  test('saving Schema JSON persists only the JSON draft, leaving the persisted HTML unchanged', async () => {
    seedSchemaPresetSwitchSettings();

    const persisted = await saveAndReloadSchemaDrafts('json', 'save-schema-json');
    expect(persisted.json).toContain('location');
    expect(persisted.html).toBe('<div>default</div>');
  });

  test('saving Schema HTML persists only the HTML draft, leaving the persisted JSON unchanged', async () => {
    seedSchemaPresetSwitchSettings();

    const persisted = await saveAndReloadSchemaDrafts('html', 'save-schema-html');
    expect(persisted.json).toContain('scene');
    expect(persisted.html).toBe('<div>updated default</div>');
  });

  test.each(['save-schema-json', 'save-schema-html'] as const)(
    'when both drafts are edited and valid together, %s persists both (e.g. a field rename)',
    async (saveButtonTestId) => {
      seedSchemaPresetSwitchSettings();

      const persisted = await saveAndReloadSchemaDrafts('both', saveButtonTestId);
      expect(persisted.json).toContain('location');
      expect(persisted.html).toBe('<div>updated default</div>');
    },
  );

  test('an invalid Schema HTML draft blocks only its own save action, not the independent Schema JSON save', async () => {
    mockSettings.schemaPresets = {
      default: {
        name: 'Default',
        value: { type: 'object', properties: { scene: { type: 'string' } }, required: ['scene'] },
        html: '<div>default</div>',
      },
    };
    syncDefaultModuleSchemaFromFlatSettings();

    const container = renderSettings();
    const setSchemaJsonButton = container.querySelector('[data-testid="set-schema-json-location"]');
    const setInvalidSchemaHtmlButton = container.querySelector('[data-testid="set-schema-html-invalid"]');

    if (!(setSchemaJsonButton instanceof HTMLButtonElement)) {
      throw new Error('Set schema JSON button not found');
    }
    if (!(setInvalidSchemaHtmlButton instanceof HTMLButtonElement)) {
      throw new Error('Set invalid schema HTML button not found');
    }

    await act(async () => {
      setSchemaJsonButton.click();
      setInvalidSchemaHtmlButton.click();
      await Promise.resolve();
    });

    const saveSchemaJsonButton = container.querySelector('[data-testid="save-schema-json"]');
    const saveSchemaHtmlButton = container.querySelector('[data-testid="save-schema-html"]');
    if (!(saveSchemaJsonButton instanceof HTMLButtonElement)) {
      throw new Error('Save schema JSON button not found');
    }
    if (!(saveSchemaHtmlButton instanceof HTMLButtonElement)) {
      throw new Error('Save schema HTML button not found');
    }

    // Schema JSON pairs against the currently PERSISTED Schema HTML (still valid), not the invalid
    // draft, so it stays available; only the Schema HTML save action - gated on its own draft's
    // validity - is blocked.
    expect(saveSchemaJsonButton.disabled).toBe(false);
    expect(saveSchemaHtmlButton.disabled).toBe(true);

    await act(async () => {
      saveSchemaJsonButton.click();
      await Promise.resolve();
    });

    // Asserts against the module's own persisted presets object (not the vestigial top-level
    // `mockSettings.schemaPresets` this test seeded from) - saving reassigns a new presets object
    // onto the module, decoupling it from whatever object `mockSettings.schemaPresets` still points to.
    expect(mockSettings.modules[0].schema.presets.default.value).toEqual({ type: 'object', properties: { location: { type: 'string' } }, required: ['location'] });
    expect(mockSettings.modules[0].schema.presets.default.html).toBe('<div>default</div>');
    expect(saveSettingsMock).toHaveBeenCalled();
  });

  test('generates an HTML draft from the current Schema JSON draft when it is valid', async () => {
    const container = renderSettings();
    const setSchemaJsonButton = container.querySelector('[data-testid="set-schema-json-location"]');
    const generateButton = container.querySelector('[data-testid="generate-schema-html"]');

    if (!(setSchemaJsonButton instanceof HTMLButtonElement)) {
      throw new Error('Set schema JSON button not found');
    }
    if (!(generateButton instanceof HTMLButtonElement)) {
      throw new Error('Generate schema HTML button not found');
    }

    await act(async () => {
      setSchemaJsonButton.click();
      await Promise.resolve();
    });

    expect(generateButton.disabled).toBe(false);

    await act(async () => {
      generateButton.click();
      await Promise.resolve();
    });

    const schemaHtmlTextarea = container.querySelector('[data-testid="schema-html-textarea"]');
    if (!(schemaHtmlTextarea instanceof HTMLTextAreaElement)) {
      throw new Error('Schema HTML textarea not found');
    }
    expect(schemaHtmlTextarea.value).toContain('{{data.location}}');
  });

  test('disables the generate action while the Schema JSON draft is invalid', async () => {
    const container = renderSettings();
    const setInvalidSchemaJsonButton = container.querySelector('[data-testid="set-schema-json-invalid"]');
    const generateButton = container.querySelector('[data-testid="generate-schema-html"]');

    if (!(setInvalidSchemaJsonButton instanceof HTMLButtonElement)) {
      throw new Error('Set invalid schema JSON button not found');
    }
    if (!(generateButton instanceof HTMLButtonElement)) {
      throw new Error('Generate schema HTML button not found');
    }

    await act(async () => {
      setInvalidSchemaJsonButton.click();
      await Promise.resolve();
    });

    expect(generateButton.disabled).toBe(true);
  });

  test('changing the current chat schema preset updates chat metadata without changing the global default', async () => {
    mockSettings.schemaPresets.alternate = {
      name: 'Alternate',
      value: { type: 'object', properties: { weather: { type: 'string' } }, required: ['weather'] },
      html: '<div>alternate</div>',
    };
    syncDefaultModuleSchemaFromFlatSettings();

    const saveMetadataDebounced = jest.fn();
    const context = {
      chatMetadata: { zTracker: { schemaKey: 'default' } },
      saveMetadataDebounced,
      Popup: { show: { confirm: jest.fn() } },
    };
    (globalThis as any).SillyTavern = {
      getContext: () => context,
    };

    const container = renderSettings();
    const select = container.querySelector('[data-testid="preset-select-Current Chat Schema Preset"]');
    if (!(select instanceof HTMLSelectElement)) {
      throw new Error('Current chat schema preset select not found');
    }

    await act(async () => {
      select.value = 'alternate';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    expect(context.chatMetadata).toEqual({ zTracker: { byModule: { default: { schemaKey: 'alternate' } } } });
    expect(saveMetadataDebounced).toHaveBeenCalledTimes(1);
    expect(mockSettings.schemaPreset).toBe('default');
    expect(saveSettingsMock).not.toHaveBeenCalled();
  });

  test('changing the current chat schema preset survives a rerender when the host returns fresh context wrappers', async () => {
    mockSettings.schemaPresets.alternate = {
      name: 'Alternate',
      value: { type: 'object', properties: { weather: { type: 'string' } }, required: ['weather'] },
      html: '<div>alternate</div>',
    };
    syncDefaultModuleSchemaFromFlatSettings();

    const saveMetadataDebounced = jest.fn();
    const saveMetadata = jest.fn();
    let persistedChatMetadata = { zTracker: { schemaKey: 'default' } };

    (globalThis as any).SillyTavern = {
      getContext: () => {
        const context = {
          chatMetadata: JSON.parse(JSON.stringify(persistedChatMetadata)),
          saveMetadataDebounced,
          saveMetadata: () => {
            saveMetadata();
            persistedChatMetadata = JSON.parse(JSON.stringify(context.chatMetadata));
          },
          Popup: { show: { confirm: jest.fn() } },
        };

        return context;
      },
    };

    const container = renderSettings();
    const select = container.querySelector('[data-testid="preset-select-Current Chat Schema Preset"]');
    if (!(select instanceof HTMLSelectElement)) {
      throw new Error('Current chat schema preset select not found');
    }

    await act(async () => {
      select.value = 'alternate';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    const rerenderedSelect = container.querySelector('[data-testid="preset-select-Current Chat Schema Preset"]');
    if (!(rerenderedSelect instanceof HTMLSelectElement)) {
      throw new Error('Current chat schema preset select not found after rerender');
    }

    expect(persistedChatMetadata).toEqual({ zTracker: { byModule: { default: { schemaKey: 'alternate' } } } });
    expect(saveMetadata).toHaveBeenCalledTimes(1);
    expect(rerenderedSelect.value).toBe('alternate');
    expect(mockSettings.schemaPreset).toBe('default');
  });

  test('prefers immediate saveMetadata over debounced metadata saves when both host APIs exist', async () => {
    mockSettings.schemaPresets.alternate = {
      name: 'Alternate',
      value: { type: 'object', properties: { weather: { type: 'string' } }, required: ['weather'] },
      html: '<div>alternate</div>',
    };
    syncDefaultModuleSchemaFromFlatSettings();

    const saveMetadataDebounced = jest.fn();
    const saveMetadata = jest.fn(async () => undefined);
    const context = {
      chatMetadata: { zTracker: { schemaKey: 'default' } },
      saveMetadata,
      saveMetadataDebounced,
      Popup: { show: { confirm: jest.fn() } },
    };
    (globalThis as any).SillyTavern = {
      getContext: () => context,
    };

    const container = renderSettings();
    const select = container.querySelector('[data-testid="preset-select-Current Chat Schema Preset"]');
    if (!(select instanceof HTMLSelectElement)) {
      throw new Error('Current chat schema preset select not found');
    }

    await act(async () => {
      select.value = 'alternate';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    expect(context.chatMetadata).toEqual({ zTracker: { byModule: { default: { schemaKey: 'alternate' } } } });
    expect(saveMetadata).toHaveBeenCalledTimes(1);
    expect(saveMetadataDebounced).not.toHaveBeenCalled();
  });

  test('reverts the selector and shows an error when immediate metadata save fails', async () => {
    mockSettings.schemaPresets.alternate = {
      name: 'Alternate',
      value: { type: 'object', properties: { weather: { type: 'string' } }, required: ['weather'] },
      html: '<div>alternate</div>',
    };
    syncDefaultModuleSchemaFromFlatSettings();

    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const saveMetadata = jest.fn(async () => {
      throw new Error('save failed');
    });
    const context = {
      chatMetadata: { zTracker: { schemaKey: 'default' } },
      saveMetadata,
      saveMetadataDebounced: jest.fn(),
      Popup: { show: { confirm: jest.fn() } },
    };
    (globalThis as any).SillyTavern = {
      getContext: () => context,
    };

    const container = renderSettings();
    const select = container.querySelector('[data-testid="preset-select-Current Chat Schema Preset"]');
    if (!(select instanceof HTMLSelectElement)) {
      throw new Error('Current chat schema preset select not found');
    }

    await act(async () => {
      select.value = 'alternate';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    const rerenderedSelect = container.querySelector('[data-testid="preset-select-Current Chat Schema Preset"]');
    if (!(rerenderedSelect instanceof HTMLSelectElement)) {
      throw new Error('Current chat schema preset select not found after failed save');
    }

    expect(context.chatMetadata).toEqual({ zTracker: { byModule: { default: { schemaKey: 'default' } } } });
    expect(rerenderedSelect.value).toBe('default');
    expect(stEchoMock).toHaveBeenCalledWith('error', 'Current chat schema preset could not be saved. The selector was reverted.');

    consoleErrorSpy.mockRestore();
  });

  test('current chat schema selector falls back to the global default when the chat has no stored schema key', () => {
    const context = {
      chatMetadata: {},
      saveMetadataDebounced: jest.fn(),
      Popup: { show: { confirm: jest.fn() } },
    };
    (globalThis as any).SillyTavern = {
      getContext: () => context,
    };

    const container = renderSettings();
    const select = container.querySelector('[data-testid="preset-select-Current Chat Schema Preset"]');
    if (!(select instanceof HTMLSelectElement)) {
      throw new Error('Current chat schema preset select not found');
    }

    expect(select.value).toBe('default');
  });

  test('deleting the active current chat schema preset immediately persists the fallback preset', async () => {
    mockSettings.schemaPreset = 'default';
    mockSettings.schemaPresets = {
      default: {
        name: 'Default',
        value: { type: 'object', properties: {}, required: [] },
        html: '<div>default</div>',
      },
      custom: {
        name: 'Custom',
        value: { type: 'object', properties: { scene: { type: 'string' } }, required: ['scene'] },
        html: '<div>custom</div>',
      },
    };
    syncDefaultModuleSchemaFromFlatSettings();

    const saveMetadataDebounced = jest.fn();
    const context = {
      chatMetadata: { zTracker: { schemaKey: 'custom' } },
      saveMetadataDebounced,
      Popup: { show: { confirm: jest.fn() } },
    };
    (globalThis as any).SillyTavern = {
      getContext: () => context,
    };

    const container = renderSettings();
    const deleteButton = container.querySelector('[data-testid="delete-custom-preset"]');
    if (!(deleteButton instanceof HTMLButtonElement)) {
      throw new Error('Delete custom preset button not found');
    }

    await act(async () => {
      deleteButton.click();
      await Promise.resolve();
    });

    expect(context.chatMetadata).toEqual({ zTracker: { byModule: { default: { schemaKey: 'default' } } } });
    expect(saveMetadataDebounced).toHaveBeenCalledTimes(1);
    expect(saveSettingsMock).toHaveBeenCalled();
  });

  test('renaming a preset migrates the current chat schema key to the renamed preset', async () => {
    mockSettings.schemaPreset = 'custom';
    mockSettings.schemaPresets = {
      default: {
        name: 'Default',
        value: { type: 'object', properties: {}, required: [] },
        html: '<div>default</div>',
      },
      custom: {
        name: 'Custom',
        value: { type: 'object', properties: { scene: { type: 'string' } }, required: ['scene'] },
        html: '<div>custom</div>',
      },
    };
    syncDefaultModuleSchemaFromFlatSettings();

    const saveMetadataDebounced = jest.fn();
    const context = {
      chatMetadata: { zTracker: { schemaKey: 'custom' } },
      saveMetadataDebounced,
      Popup: { show: { confirm: jest.fn() } },
    };
    (globalThis as any).SillyTavern = {
      getContext: () => context,
    };

    const container = renderSettings();
    const renameButton = container.querySelector('[data-testid="rename-custom-preset"]');
    if (!(renameButton instanceof HTMLButtonElement)) {
      throw new Error('Rename custom preset button not found');
    }

    await act(async () => {
      renameButton.click();
      await Promise.resolve();
    });

    expect(context.chatMetadata).toEqual({ zTracker: { byModule: { default: { schemaKey: 'renamed-custom' } } } });
    expect(saveMetadataDebounced).toHaveBeenCalledTimes(1);
    const currentChatSelect = container.querySelector('[data-testid="preset-select-Current Chat Schema Preset"]');
    if (!(currentChatSelect instanceof HTMLSelectElement)) {
      throw new Error('Current chat schema preset select not found');
    }
    expect(currentChatSelect.value).toBe('renamed-custom');
    expect(saveSettingsMock).toHaveBeenCalled();
  });

  test('stale current chat schema state still resolves the fallback preset in the selector', () => {
    mockSettings.schemaPresets = {
      default: {
        name: 'Default',
        value: { type: 'object', properties: {}, required: [] },
        html: '<div>default</div>',
      },
    };

    const context = {
      chatMetadata: { zTracker: { schemaKey: 'removed' } },
      saveMetadataDebounced: jest.fn(),
      Popup: { show: { confirm: jest.fn() } },
    };
    (globalThis as any).SillyTavern = {
      getContext: () => context,
    };

    const container = renderSettings();
    const select = container.querySelector('[data-testid="preset-select-Current Chat Schema Preset"]');
    if (!(select instanceof HTMLSelectElement)) {
      throw new Error('Current chat schema preset select not found');
    }

    expect(select.value).toBe('default');
  });

  test('detail section updates only the selected module', async () => {
    const modules = seedModuleSettings();
    const container = renderSettings();
    const agendaButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('Agenda'));
    if (!(agendaButton instanceof HTMLButtonElement)) {
      throw new Error('Agenda module button not found');
    }

    await act(async () => {
      agendaButton.click();
      await Promise.resolve();
    });

    const sectionButton = container.querySelector('[data-testid="set-section-connection-saved"]');
    if (!(sectionButton instanceof HTMLButtonElement)) {
      throw new Error('Section connection update button not found');
    }

    await act(async () => {
      sectionButton.click();
      await Promise.resolve();
    });

    expect(modules[0].connection.source).toBe('active');
    expect(modules[1].connection.source).toBe('saved');
    expect(saveSettingsMock).toHaveBeenCalled();
  });

  test('editing a field self-heals instead of silently no-opping when modules is a genuinely empty array', async () => {
    // Simulates every fresh-install seed template failing (see src/fresh-install-seeding.ts):
    // settings.modules is a real empty array, not undefined/missing.
    mockSettings.modules = [];
    const container = renderSettings();

    const nameLabel = Array.from(container.querySelectorAll('label')).find((label) => label.textContent === 'Module Name');
    const nameInput = nameLabel?.parentElement?.querySelector('input');
    if (!(nameInput instanceof HTMLInputElement)) {
      throw new Error('Module Name input not found');
    }

    await act(async () => {
      // React tracks a text <input>'s value via a hidden internal tracker so it can tell native
      // DOM mutations apart from its own reconciliation; a plain `.value = ...` assignment doesn't
      // update that tracker, so the synthetic onChange never fires. Using the native property
      // setter (bypassing React's overridden setter) before dispatching 'input' is the standard
      // workaround - see React's ChangeEventPlugin / react-dom-test-utils Simulate internals.
      const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      nativeInputValueSetter?.call(nameInput, 'Renamed Tracker');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });

    // Before the self-heal fix, this would silently no-op: mockSettings.modules would still be [].
    expect(mockSettings.modules).toHaveLength(1);
    expect(saveSettingsMock).toHaveBeenCalled();
  });

  // Both modules intentionally use the shipped "default" schema preset key, matching every shipped
  // Module template, so this exercises the case where the preset key alone cannot distinguish them.
  function seedModulesWithMatchingPresetKeyDistinctSchemas() {
    const modules = seedModuleSettings();
    modules[0].schema.preset = 'default';
    modules[0].schema.presets = {
      default: {
        name: 'Default',
        value: { type: 'object', properties: { mood: { type: 'string' } }, required: ['mood'] },
        html: '<div>default module</div>',
      },
    };
    modules[1].schema.preset = 'default';
    modules[1].schema.presets = {
      default: {
        name: 'Default',
        value: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] },
        html: '<div>agenda module</div>',
      },
    };
    return modules;
  }

  function getSchemaTextareas(container: HTMLElement) {
    const schemaJsonTextarea = container.querySelector('[data-testid="schema-json-textarea"]');
    const schemaHtmlTextarea = container.querySelector('[data-testid="schema-html-textarea"]');
    if (!(schemaJsonTextarea instanceof HTMLTextAreaElement) || !(schemaHtmlTextarea instanceof HTMLTextAreaElement)) {
      throw new Error('Schema textareas not found');
    }
    return { schemaJsonTextarea, schemaHtmlTextarea };
  }

  test('switching modules refreshes the schema editor even when both modules use the same schema preset key', async () => {
    seedModulesWithMatchingPresetKeyDistinctSchemas();
    const container = renderSettings();

    const initialTextareas = getSchemaTextareas(container);
    expect(initialTextareas.schemaJsonTextarea.value).toContain('mood');
    expect(initialTextareas.schemaHtmlTextarea.value).toBe('<div>default module</div>');

    const agendaButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('Agenda'));
    if (!(agendaButton instanceof HTMLButtonElement)) {
      throw new Error('Agenda module button not found');
    }

    await act(async () => {
      agendaButton.click();
      await Promise.resolve();
    });

    const switchedTextareas = getSchemaTextareas(container);
    expect(switchedTextareas.schemaJsonTextarea.value).toContain('task');
    expect(switchedTextareas.schemaJsonTextarea.value).not.toContain('mood');
    expect(switchedTextareas.schemaHtmlTextarea.value).toBe('<div>agenda module</div>');
  });

  test('switching modules discards an unsaved schema draft instead of carrying it over', async () => {
    seedModulesWithMatchingPresetKeyDistinctSchemas();
    const container = renderSettings();

    const setSchemaJsonLocationButton = container.querySelector('[data-testid="set-schema-json-location"]');
    if (!(setSchemaJsonLocationButton instanceof HTMLButtonElement)) {
      throw new Error('Set schema JSON button not found');
    }

    // Leave an unsaved draft on the first module without saving it.
    await act(async () => {
      setSchemaJsonLocationButton.click();
      await Promise.resolve();
    });

    expect(getSchemaTextareas(container).schemaJsonTextarea.value).toContain('location');

    const agendaButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('Agenda'));
    if (!(agendaButton instanceof HTMLButtonElement)) {
      throw new Error('Agenda module button not found');
    }

    await act(async () => {
      agendaButton.click();
      await Promise.resolve();
    });

    // The unsaved "location" draft must be discarded, replaced by the newly selected module's own text.
    const switchedTextareas = getSchemaTextareas(container);
    expect(switchedTextareas.schemaJsonTextarea.value).not.toContain('location');
    expect(switchedTextareas.schemaJsonTextarea.value).toContain('task');
  });

  test('deleting the selected module refreshes the schema editor to the fallback module', async () => {
    seedModulesWithMatchingPresetKeyDistinctSchemas();
    sillyTavernContext.chat = [];
    sillyTavernContext.Popup.show.confirm.mockResolvedValue(true);

    const container = renderSettings();
    expect(getSchemaTextareas(container).schemaJsonTextarea.value).toContain('mood');

    const deleteButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Delete');
    if (!(deleteButton instanceof HTMLButtonElement)) {
      throw new Error('Delete button not found');
    }

    await act(async () => {
      deleteButton.click();
      await Promise.resolve();
    });

    expect(mockSettings.modules.map((module: any) => module.id)).toEqual(['agenda']);
    const fallbackTextareas = getSchemaTextareas(container);
    expect(fallbackTextareas.schemaJsonTextarea.value).toContain('task');
    expect(fallbackTextareas.schemaJsonTextarea.value).not.toContain('mood');
    expect(fallbackTextareas.schemaHtmlTextarea.value).toBe('<div>agenda module</div>');
  });

  test('module list can add clone and reorder modules', async () => {
    seedModuleSettings();
    const container = renderSettings();
    const buttons = () => Array.from(container.querySelectorAll('button'));
    const clickByText = async (text: string) => {
      const button = buttons().find((candidate) => candidate.textContent?.trim() === text);
      if (!(button instanceof HTMLButtonElement)) {
        throw new Error(`${text} button not found`);
      }
      await act(async () => {
        button.click();
        await Promise.resolve();
      });
    };

    await clickByText('Add');
    expect(mockSettings.modules.map((module: any) => module.name)).toContain('Module 3');
    // The newly added Module becomes selected and uses zTracker's generic placeholder schema (title
    // "CustomTracker"), distinct from the placeholder schema on the two seeded mock Modules, so this
    // also confirms the schema editor followed the selection to the new Module rather than showing
    // a stale previously-selected Module's text.
    expect(getSchemaTextareas(container).schemaJsonTextarea.value).toContain('CustomTracker');

    await clickByText('Clone');
    expect(mockSettings.modules.some((module: any) => module.name === 'Module 3 Copy')).toBe(true);
    expect(getSchemaTextareas(container).schemaJsonTextarea.value).toContain('CustomTracker');

    const selectedBeforeMove = mockSettings.modules.findIndex((module: any) => module.name === 'Module 3 Copy');
    await clickByText('Up');
    const selectedAfterMove = mockSettings.modules.findIndex((module: any) => module.name === 'Module 3 Copy');
    expect(selectedAfterMove).toBe(selectedBeforeMove - 1);
    expect(mockSettings.modules.map((module: any) => module.order)).toEqual([0, 1, 2, 3]);
  });

  test('Module toolbar separates creation from selection actions, shows the chaining hint, and reordering updates positions', async () => {
    seedModuleSettings();
    const container = renderSettings();
    const labelsIn = (selector: string) =>
      Array.from(container.querySelectorAll(`${selector} button`)).map((button) => button.textContent?.trim());

    expect(labelsIn('.ztracker-module-header')).toEqual(['Add', 'Import']);
    const selectionRow = container.querySelector('.ztracker-module-manager > .ztracker-button-row') as HTMLElement;
    expect(Array.from(selectionRow.querySelectorAll('button')).map((button) => button.textContent?.trim())).toEqual([
      'Up',
      'Down',
      'Clone',
      'Export',
      'Delete',
    ]);
    expect(selectionRow.querySelector('button.ztracker-btn-danger')?.textContent?.trim()).toBe('Delete');
    expect(container.textContent).toContain('A Module can only chain in the history of Modules listed above it.');

    const rowNames = () => Array.from(container.querySelectorAll('.ztracker-module-row-name')).map((name) => name.textContent);
    const [first, second] = rowNames();
    const secondRow = container.querySelectorAll('button.ztracker-module-row')[1] as HTMLButtonElement;
    await act(async () => {
      secondRow.click();
    });
    const up = Array.from(selectionRow.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Up');
    await act(async () => {
      (up as HTMLButtonElement).click();
    });

    expect(rowNames()).toEqual([second, first]);
    expect(Array.from(container.querySelectorAll('.ztracker-module-row-position')).map((p) => p.textContent)).toEqual(['1.', '2.']);
  });

  test('deleting a module removes its saved tracker data from the current chat', async () => {
    seedModuleSettings();
    sillyTavernContext.chat = [
      { extra: { zTracker: { byId: { agenda: { value: { task: 'old' } }, default: { value: { mood: 'ok' } } } } } },
      { extra: { zTracker: { byId: { agenda: { value: { task: 'later' } } } } } },
    ];
    sillyTavernContext.Popup.show.confirm.mockResolvedValue(true);

    const container = renderSettings();
    const agendaButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('Agenda'));
    if (!(agendaButton instanceof HTMLButtonElement)) {
      throw new Error('Agenda module button not found');
    }

    await act(async () => {
      agendaButton.click();
      await Promise.resolve();
    });

    const deleteButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Delete');
    if (!(deleteButton instanceof HTMLButtonElement)) {
      throw new Error('Delete button not found');
    }

    await act(async () => {
      deleteButton.click();
      await Promise.resolve();
    });

    expect(mockSettings.modules.map((module: any) => module.id)).toEqual(['default']);
    expect(sillyTavernContext.chat[0].extra.zTracker.byId).toEqual({ default: { value: { mood: 'ok' } } });
    expect(sillyTavernContext.chat[1].extra.zTracker.byId).toEqual({});
    expect(sillyTavernContext.saveChat).toHaveBeenCalledTimes(1);
  });

  test('deleting a module prunes include-list references on other modules', async () => {
    const modules = seedModuleSettings();
    modules[0].generation.includeModules = [
      { target: 'self', count: 1 },
      { target: 'agenda', count: 3 },
    ];
    sillyTavernContext.chat = [];
    sillyTavernContext.Popup.show.confirm.mockResolvedValue(true);

    const container = renderSettings();
    const agendaButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('Agenda'));
    if (!(agendaButton instanceof HTMLButtonElement)) {
      throw new Error('Agenda module button not found');
    }

    await act(async () => {
      agendaButton.click();
      await Promise.resolve();
    });

    const deleteButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Delete');
    if (!(deleteButton instanceof HTMLButtonElement)) {
      throw new Error('Delete button not found');
    }

    await act(async () => {
      deleteButton.click();
      await Promise.resolve();
    });

    expect(mockSettings.modules.map((module: any) => module.id)).toEqual(['default']);
    expect(mockSettings.modules[0].generation.includeModules).toEqual([{ target: 'self', count: 1 }]);
  });

  test('exports the selected module and imports valid module json', async () => {
    seedModuleSettings();
    readTextFileViaPickerMock.mockResolvedValue(JSON.stringify({ module: { name: 'Imported', connection: { source: 'saved' } } }));
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const container = renderSettings();

    const exportButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Export');
    const importButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Import');
    if (!(exportButton instanceof HTMLButtonElement) || !(importButton instanceof HTMLButtonElement)) {
      throw new Error('Import/export buttons not found');
    }

    await act(async () => {
      exportButton.click();
      await Promise.resolve();
    });

    expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlMock).toHaveBeenCalledWith('blob:module');

    await act(async () => {
      importButton.click();
      await Promise.resolve();
    });

    const imported = mockSettings.modules.find((module: any) => module.name === 'Imported');
    expect(imported?.id).toBe('imported');
    expect(imported?.connection.source).toBe('saved');
    expect(imported?.enabled).toBe(true);
    expect(stEchoMock).toHaveBeenCalledWith('success', 'Imported Module "Imported".');
    // The imported Module (no schema in the import payload, so it falls back to zTracker's generic
    // placeholder schema) becomes selected; confirms the schema editor followed the selection
    // rather than showing the previously-selected default mock Module's placeholder schema.
    expect(getSchemaTextareas(container).schemaJsonTextarea.value).toContain('CustomTracker');

    clickSpy.mockRestore();
  });

  async function importPayload(payload: unknown) {
    seedModuleSettings();
    readTextFileViaPickerMock.mockResolvedValue(JSON.stringify(payload));
    const container = renderSettings();
    const importButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Import');
    if (!(importButton instanceof HTMLButtonElement)) throw new Error('Import button not found');
    await act(async () => {
      importButton.click();
      await Promise.resolve();
    });
  }

  test('importing a module with an embedded system prompt merges it into the library and selects it', async () => {
    await importPayload({
      module: { name: 'Imported With Prompt', systemPrompt: { mode: 'library', promptKey: 'foreign' }, systemPromptDefinition: { name: 'Custom', content: 'custom system prompt text' } },
    });

    const imported = mockSettings.modules.find((module: any) => module.name === 'Imported With Prompt');
    expect(mockSettings.systemPrompts).toEqual({ custom: { name: 'Custom', content: 'custom system prompt text' } });
    expect(imported.systemPrompt).toEqual({ mode: 'library', promptKey: 'custom', savedName: '', content: '' });
    expect(imported.systemPromptDefinition).toBeUndefined();
  });

  test('importing a legacy-format module without text falls back to the local SillyTavern preset', async () => {
    readSystemPromptPresetRawMock.mockImplementation((name) => (name === 'zTracker-Old-1.0' ? '  host text  ' : undefined));
    await importPayload({ module: { name: 'Legacy', systemPrompt: { mode: 'saved', savedName: 'zTracker-Old-1.0', content: '' } } });

    expect(mockSettings.systemPrompts['ztracker-old-1-0']).toEqual({ name: 'zTracker-Old-1.0', content: '  host text  ' });
  });

  test('importing a foreign key without a definition creates no entry', async () => {
    await importPayload({ module: { name: 'Foreign', systemPrompt: { mode: 'library', promptKey: 'elsewhere' } } });

    const imported = mockSettings.modules.find((module: any) => module.name === 'Foreign');
    expect(mockSettings.systemPrompts).toEqual({});
    expect(imported.systemPrompt.promptKey).toBe('');
  });

  test('importing a module with a malformed include list is repaired instead of crashing the settings panel', async () => {
    const modules = seedModuleSettings();
    readTextFileViaPickerMock.mockResolvedValue(JSON.stringify({
      module: { name: 'Malformed', generation: { includeModules: [{ target: modules[1].id, count: 3 }] } },
    }));
    const container = renderSettings();
    const importButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Import');
    if (!(importButton instanceof HTMLButtonElement)) {
      throw new Error('Import button not found');
    }

    await act(async () => {
      importButton.click();
      await Promise.resolve();
    });

    const imported = mockSettings.modules.find((module: any) => module.name === 'Malformed');
    // The mandatory self entry is added even though the imported JSON never included one.
    expect(imported?.generation.includeModules).toEqual([
      { target: 'self', count: expect.any(Number) },
      { target: modules[1].id, count: 3 },
    ]);

    // Selecting the imported module and re-rendering must not throw despite the repaired list.
    // (TrackerGenerationSection/IncludeModulesSection render is mocked out in this test file;
    // see settings-sections.test.ts for the real IncludeModulesSection render-safety coverage.)
    const importedButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.includes('Malformed'));
    if (!(importedButton instanceof HTMLButtonElement)) {
      throw new Error('Imported module button not found');
    }
    await act(async () => {
      importedButton.click();
      await Promise.resolve();
    });
  });

  test('importing a module exported with the legacy {enabled, mode} auto shape preserves its configured direction', async () => {
    seedModuleSettings();
    // Simulates a Module JSON exported before auto-mode split into independent enabled/direction
    // fields: `enabled` was always derived from `mode !== 'none'`, so only `mode` carries real
    // information here.
    readTextFileViaPickerMock.mockResolvedValue(JSON.stringify({
      module: { name: 'Legacy Auto', auto: { enabled: true, mode: 'responses' } },
    }));
    const container = renderSettings();
    const importButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Import');
    if (!(importButton instanceof HTMLButtonElement)) {
      throw new Error('Import button not found');
    }

    await act(async () => {
      importButton.click();
      await Promise.resolve();
    });

    const imported = mockSettings.modules.find((module: any) => module.name === 'Legacy Auto');
    expect(imported?.auto).toEqual({ enabled: true, direction: 'responses' });
  });

  test('importing a module exported with a legacy disabled {enabled, mode} auto shape falls back to the default direction', async () => {
    seedModuleSettings();
    readTextFileViaPickerMock.mockResolvedValue(JSON.stringify({
      module: { name: 'Legacy Disabled Auto', auto: { enabled: false, mode: 'none' } },
    }));
    const container = renderSettings();
    const importButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Import');
    if (!(importButton instanceof HTMLButtonElement)) {
      throw new Error('Import button not found');
    }

    await act(async () => {
      importButton.click();
      await Promise.resolve();
    });

    const imported = mockSettings.modules.find((module: any) => module.name === 'Legacy Disabled Auto');
    expect(imported?.auto).toEqual({ enabled: false, direction: 'both' });
    expect((imported?.auto as any)?.mode).toBeUndefined();
  });

  test('cancelled module import does not change modules', async () => {
    seedModuleSettings();
    readTextFileViaPickerMock.mockResolvedValue(null);
    const container = renderSettings();
    const importButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Import');
    if (!(importButton instanceof HTMLButtonElement)) {
      throw new Error('Import button not found');
    }

    await act(async () => {
      importButton.click();
      await Promise.resolve();
    });

    expect(mockSettings.modules.map((module: any) => module.id)).toEqual(['default', 'agenda']);
    expect(stEchoMock).not.toHaveBeenCalled();
    expect(saveSettingsMock).not.toHaveBeenCalled();
  });

  test('invalid module import shows a warning and does not change modules', async () => {
    seedModuleSettings();
    readTextFileViaPickerMock.mockResolvedValue('{bad json');
    const container = renderSettings();
    const importButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Import');
    if (!(importButton instanceof HTMLButtonElement)) {
      throw new Error('Import button not found');
    }

    await act(async () => {
      importButton.click();
      await Promise.resolve();
    });

    expect(mockSettings.modules.map((module: any) => module.id)).toEqual(['default', 'agenda']);
    expect(stEchoMock).toHaveBeenCalledWith('warning', 'The selected file is not a valid zTracker Module export.');
    expect(saveSettingsMock).not.toHaveBeenCalled();
  });
});