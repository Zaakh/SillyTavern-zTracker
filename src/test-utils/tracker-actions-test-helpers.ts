import { jest } from '@jest/globals';
import {
  createSillyTavernHost,
  installExtensionsMenuDom,
  installSillyTavernHost,
} from './sillytavern-host-harness.js';

/** Shared mocks and harness helpers for tracker-action tests. */
/** Callbacks the tracker generator invokes around a request; mirrors the hooks object passed by tracker-actions. */
export type GeneratorHooks = {
  onStart: (requestId: string) => void;
  onFinish: (requestId: string, data: unknown, error: unknown) => void;
};

/** Loosely typed mock for casting module-level jest.fn() mocks whose args the test inspects freely; deliberately skips argument/return type checking. */
export type AnyMock = jest.Mock<(...args: any[]) => any>;

export const buildPromptMock = jest.fn<() => Promise<{ result: Array<{ role: string; content: string; name?: string }> }>>();
export const applyTrackerUpdateAndRenderMock = jest.fn();
export const renderTrackerWithDepsMock = jest.fn();
export const stEchoMock = jest.fn();
export const runPostGenerationScriptMock = jest.fn(async (..._args: unknown[]) => undefined);
jest.unstable_mockModule('../post-generation-script.js', () => ({ runPostGenerationScript: runPostGenerationScriptMock }));
export const getWorldInfosMock = jest.fn<(...args: unknown[]) => Promise<Record<string, unknown[]>>>(async () => ({}));
export const loadWorldInfoBookByNameMock = jest.fn<(name: string) => Promise<{ name: string; entries: unknown[] } | null>>();
export const loadFullWorldInfoEntriesMock = jest.fn<(name: string) => Promise<Array<Record<string, unknown>> | null>>();
export const scanWorldInfoMock = jest.fn<(options: any) => Promise<{ text: string; entries: any[] | null; unavailable?: boolean }>>(
  async () => ({ text: '', entries: [] }),
);
export const includeZTrackerMessagesMock = jest.fn((messages: Array<unknown>) => [...messages]);
const embeddedTrackerSnapshotMarker = Symbol('embeddedTrackerSnapshot');

function resolveMockSpeakerName(message: { name?: unknown; source?: { name?: unknown } }): string | undefined {
  if (typeof message.name === 'string' && message.name.trim().length > 0) {
    return message.name.trim();
  }

  if (typeof message.source?.name === 'string' && message.source.name.trim().length > 0) {
    return message.source.name.trim();
  }

  return undefined;
}

function insertMockUserAlignmentMessage(
  messages: Array<{ role?: string; content?: string; name?: string; ignoreInstruct?: boolean; source?: { name?: string } }>,
  options: { userAlignmentMessage?: string; userName?: string },
) {
  const alignmentMessage = options.userAlignmentMessage?.trim();
  if (!alignmentMessage) {
    return [...messages];
  }

  const firstNonSystemIndex = messages.findIndex((message) => message.role !== 'system');
  if (firstNonSystemIndex === -1 || messages[firstNonSystemIndex].role !== 'assistant') {
    return [...messages];
  }

  const userName = options.userName?.trim();
  return [
    ...messages.slice(0, firstNonSystemIndex),
    {
      role: 'user',
      content: alignmentMessage,
      ...(userName ? { name: userName } : {}),
    },
    ...messages.slice(firstNonSystemIndex),
  ];
}

function sanitizeMessagesForGenerationMockImpl(
  messages: Array<{ role?: string; content?: string; name?: string; ignoreInstruct?: boolean; source?: { name?: string } }>,
  options: { inlineNamesIntoContent?: boolean; userAlignmentMessage?: string; userName?: string } = {},
) {
  return insertMockUserAlignmentMessage(messages, options).map((message) => {
    const name = resolveMockSpeakerName(message);
    const shouldInlineName =
      !!options.inlineNamesIntoContent
      && !!name
      && (message.role === 'assistant' || message.role === 'user');
    const baseContent = typeof message.content === 'string' ? message.content : '';
    const content = shouldInlineName && !baseContent.startsWith(`${name}:`) ? `${name}: ${baseContent}` : baseContent;

    return {
      role: message.role,
      content,
      ...(!shouldInlineName && name ? { name } : {}),
      ...(typeof message.ignoreInstruct === 'boolean' ? { ignoreInstruct: message.ignoreInstruct } : {}),
    };
  });
}

export const sanitizeMessagesForGenerationMock = jest.fn(sanitizeMessagesForGenerationMockImpl);

function normalizeTrackerGenerationConversationRolesImpl(
  messages: Array<{ role?: string }>,
  settings: { trackerGenerationConversationRoleMode?: 'preserve' | 'all_assistant' },
) {
  return messages.map((message) => (
    settings?.trackerGenerationConversationRoleMode === 'all_assistant'
      && message?.role === 'user'
      && !(message as any)[embeddedTrackerSnapshotMarker]
      ? { ...message, role: 'assistant' }
      : message
  ));
}

export function markEmbeddedTrackerSnapshot<T extends object>(message: T): T {
  Object.defineProperty(message, embeddedTrackerSnapshotMarker, {
    value: true,
  });
  return message;
}

export const normalizeTrackerGenerationConversationRolesMock = jest.fn(normalizeTrackerGenerationConversationRolesImpl);

jest.unstable_mockModule('sillytavern-utils-lib', () => ({
  buildPrompt: buildPromptMock,
  Generator: class GeneratorMock {},
  getWorldInfos: getWorldInfosMock,
  Message: class MessageMock {},
}));

jest.unstable_mockModule('sillytavern-utils-lib/config', () => ({
  characters: [],
  selected_group: false,
  st_echo: stEchoMock,
  st_getMaxContextSize: () => 8192,
  st_formatWorldInfo: (text: string, opts?: { wiFormat?: string }) => (opts?.wiFormat ? opts.wiFormat.replace('{0}', text) : text),
}));

jest.unstable_mockModule('sillytavern-utils-lib/types/popup', () => ({
  POPUP_RESULT: { AFFIRMATIVE: 'affirmative', CANCELLED: 'cancelled' },
  POPUP_TYPE: { CONFIRM: 'confirm', TEXT: 'text' },
}));

jest.unstable_mockModule('../parser.js', () => ({
  parseResponse: jest.fn(),
}));

jest.unstable_mockModule('../schema-to-example.js', () => ({
  schemaToExample: jest.fn(),
  schemaToPromptSchema: jest.fn(),
}));

jest.unstable_mockModule('../sillytavern-world-info.js', () => ({
  loadWorldInfoBookByName: loadWorldInfoBookByNameMock,
  loadFullWorldInfoEntries: loadFullWorldInfoEntriesMock,
}));

// Only the scan call is faked; the input builders stay real so scan inputs can be asserted.
const realWorldInfoScan = await import('../world-info-scan.js');
export const realScanWorldInfo = realWorldInfoScan.scanWorldInfo;
jest.unstable_mockModule('../world-info-scan.js', () => ({ ...realWorldInfoScan, scanWorldInfo: scanWorldInfoMock }));

jest.unstable_mockModule('../tracker.js', () => ({
  applyTrackerUpdateAndRender: applyTrackerUpdateAndRenderMock,
  CHAT_METADATA_SCHEMA_PRESET_KEY: 'schemaKey',
  CHAT_MESSAGE_SCHEMA_HTML_KEY: 'schemaHtml',
  CHAT_MESSAGE_PENDING_REDACTIONS_KEY: 'pendingRedactions',
  CHAT_MESSAGE_SCHEMA_PRESET_KEY: 'schemaKey',
  CHAT_MESSAGE_SCHEMA_VALUE_KEY: 'schemaValue',
  CHAT_MESSAGE_PARTS_ORDER_KEY: 'partsOrder',
  getTrackerModuleRecord: jest.fn((message: any, moduleId = 'default') => (
    message?.extra?.zTracker?.byId?.[moduleId as string] ?? message?.extra?.zTracker
  )),
  deriveEmbeddedTrackerSpeakerName: jest.fn((settings: { embedZTrackerSnapshotHeader?: string }) => {
    const trimmed = (settings.embedZTrackerSnapshotHeader ?? '').replace(/:+\s*$/, '').trim();
    return trimmed || 'Tracker';
  }),
  findRenderedModuleBlock: jest.fn((messageBlock: Element | null | undefined, moduleId: string) => (
    Array.from(messageBlock?.querySelectorAll('.mes_ztracker') ?? [])
      .find((element) => (element as HTMLElement).dataset.ztrackerModule === moduleId)
  )),
  extractLeadingSystemPrompt: jest.fn((messages: Array<{ role: string; content: string }>) => {
    const firstNonSystemIndex = messages.findIndex((message) => message.role !== 'system');
    if (firstNonSystemIndex === 0) {
      return { remainingMessages: [...messages] };
    }

    const systemMessages = (firstNonSystemIndex === -1 ? messages : messages.slice(0, firstNonSystemIndex))
      .map((message) => message.content.trim())
      .filter((content) => content.length > 0);

    return {
      ...(systemMessages.length > 0 ? { systemPrompt: systemMessages.join('\n\n') } : {}),
      remainingMessages: firstNonSystemIndex === -1 ? [] : messages.slice(firstNonSystemIndex),
    };
  }),
  includeZTrackerMessages: includeZTrackerMessagesMock,
  normalizeTrackerGenerationConversationRoles: normalizeTrackerGenerationConversationRolesMock,
  sanitizeMessagesForGeneration: sanitizeMessagesForGenerationMock,
}));

jest.unstable_mockModule('../tracker-parts.js', () => ({
  buildArrayItemCleanupTarget: jest.fn((partKey: string, index: number, options?: Record<string, unknown>) => ({
    kind: 'array-item',
    partKey,
    index,
    ...(options ?? {}),
  })),
  buildArrayItemFieldSchema: jest.fn(),
  buildArrayItemFieldCleanupTarget: jest.fn((partKey: string, index: number, fieldKey: string, options?: Record<string, unknown>) => ({
    kind: 'array-item-field',
    partKey,
    index,
    fieldKey,
    ...(options ?? {}),
  })),
  buildArrayItemSchema: jest.fn(),
  buildPendingRedactions: jest.fn((targets: Array<unknown>, options?: { schemaPresetKey?: string }) => ({
    version: 1,
    targets,
    ...(options?.schemaPresetKey ? { schemaPresetKey: options.schemaPresetKey } : {}),
  })),
  buildTopLevelPartSchema: jest.fn(),
  clearTrackerCleanupTargets: jest.fn((currentTracker: Record<string, unknown>) => ({ ...currentTracker })),
  findArrayItemIndexByIdentity: jest.fn(),
  findArrayItemIndexByName: jest.fn(),
  findTrackerCleanupTarget: jest.fn((targets: Array<Record<string, unknown>>, target: Record<string, unknown>) =>
    targets.find((existing) => {
      if (existing?.kind !== target?.kind || existing?.partKey !== target?.partKey) {
        return false;
      }

      if (existing?.kind === 'part') {
        return true;
      }

      const existingIdKey = typeof existing?.idKey === 'string' ? existing.idKey : undefined;
      const targetIdKey = typeof target?.idKey === 'string' ? target.idKey : undefined;
      const existingIdValue = typeof existing?.idValue === 'string' ? existing.idValue : undefined;
      const targetIdValue = typeof target?.idValue === 'string' ? target.idValue : undefined;
      if (existingIdKey && targetIdKey && existingIdValue && targetIdValue) {
        return existingIdKey === targetIdKey && existingIdValue === targetIdValue && existing?.fieldKey === target?.fieldKey;
      }

      return existing?.index === target?.index && existing?.fieldKey === target?.fieldKey;
    }),
  ),
  getArrayItemIdentityKey: jest.fn(() => 'name'),
  getPendingRedactionSchemaPresetKey: jest.fn((value: { schemaPresetKey?: string } | undefined) => value?.schemaPresetKey),
  getPendingRedactionTargets: jest.fn((value: { targets?: Array<unknown> } | undefined) => value?.targets ?? []),
  hasTrackerCleanupTarget: jest.fn((targets: Array<Record<string, unknown>>, target: Record<string, unknown>) =>
    targets.some((existing) => {
      if (existing?.kind !== target?.kind || existing?.partKey !== target?.partKey) {
        return false;
      }

      if (existing?.kind === 'part') {
        return true;
      }

      const existingIdKey = typeof existing?.idKey === 'string' ? existing.idKey : undefined;
      const targetIdKey = typeof target?.idKey === 'string' ? target.idKey : undefined;
      const existingIdValue = typeof existing?.idValue === 'string' ? existing.idValue : undefined;
      const targetIdValue = typeof target?.idValue === 'string' ? target.idValue : undefined;
      if (existingIdKey && targetIdKey && existingIdValue && targetIdValue) {
        return existingIdKey === targetIdKey && existingIdValue === targetIdValue && existing?.fieldKey === target?.fieldKey;
      }

      return existing?.index === target?.index && existing?.fieldKey === target?.fieldKey;
    }),
  ),
  isSameTrackerCleanupTarget: jest.fn((left: Record<string, unknown>, right: Record<string, unknown>) => {
    if (left?.kind !== right?.kind || left?.partKey !== right?.partKey) {
      return false;
    }

    if (left?.kind === 'part') {
      return true;
    }

    const leftIdKey = typeof left?.idKey === 'string' ? left.idKey : undefined;
    const rightIdKey = typeof right?.idKey === 'string' ? right.idKey : undefined;
    const leftIdValue = typeof left?.idValue === 'string' ? left.idValue : undefined;
    const rightIdValue = typeof right?.idValue === 'string' ? right.idValue : undefined;
    if (leftIdKey && rightIdKey && leftIdValue && rightIdValue) {
      return leftIdKey === rightIdKey && leftIdValue === rightIdValue && left?.fieldKey === right?.fieldKey;
    }

    return left?.index === right?.index && left?.fieldKey === right?.fieldKey;
  }),
  resolveTopLevelPartsOrder: jest.fn(() => ['time']),
  mergeTrackerPart: jest.fn(),
  normalizeTrackerCleanupTargets: jest.fn((targets: Array<unknown>) => targets),
  redactTrackerArrayItemValue: jest.fn(),
  redactTrackerPartValue: jest.fn(),
  removePendingRedactionTargets: jest.fn((value: { targets?: Array<unknown> } | undefined) => value),
  replaceTrackerArrayItem: jest.fn(),
  replaceTrackerArrayItemField: jest.fn(),
  redactTrackerArrayItemFieldValue: jest.fn(),
  sanitizeArrayItemFieldKeys: jest.fn((fieldKeys: Array<unknown>, idKey: string, schemaFieldKeys?: string[]) => {
    const allowedFieldKeys = Array.isArray(schemaFieldKeys) && schemaFieldKeys.length > 0 ? new Set(schemaFieldKeys) : undefined;

    return fieldKeys.filter(
      (fieldKey): fieldKey is string =>
        typeof fieldKey === 'string' &&
        fieldKey.trim().length > 0 &&
        fieldKey !== 'name' &&
        fieldKey !== idKey &&
        fieldKey !== 'required' &&
        (!allowedFieldKeys || allowedFieldKeys.has(fieldKey)),
    );
  }),
}));

jest.unstable_mockModule('../ui/templates.js', () => ({
  checkTemplateUrl: jest.fn(),
  getExtensionRoot: jest.fn(() => 'root'),
  getTemplateUrl: jest.fn(() => 'url'),
}));

jest.unstable_mockModule('../ui/debug.js', () => ({
  captureTrackerRequestDebugSnapshot: jest.fn(),
  debugLog: jest.fn(),
  isDebugLoggingEnabled: jest.fn(() => false),
}));

export const { createTrackerActions } = await import('../ui/tracker-actions.js');
export const { PromptEngineeringMode, TrackerWorldInfoPolicyMode, createTrackerModuleFromLegacySettings } = await import('../config.js');
export const { parseResponse } = await import('../parser.js');
export const { schemaToExample, schemaToPromptSchema } = await import('../schema-to-example.js');

export const TEST_IMPORT_META_URL = import.meta.url;

/** Returns the default extension settings used across tracker-action tests. */
export function makeSettings(overrides: Record<string, unknown> = {}) {
  return {
    connectionSource: 'saved',
    profileId: 'profile-1',
    trackerSystemPromptMode: 'library',
    trackerSystemPromptKey: 'ztracker',
    systemPrompts: { ztracker: { name: 'zTracker', content: 'Saved tracker system prompt' } },
    maxResponseToken: 512,
    promptEngineeringMode: PromptEngineeringMode.NATIVE,
    prompt: 'Generate tracker JSON',
    promptJson: '',
    promptXml: '',
    promptToon: '',
    skipFirstXMessages: 0,
    includeLastXMessages: 0,
    skipCharacterCardInTrackerGeneration: false,
    trackerGenerationConversationRoleMode: 'preserve',
    includeLastXZTrackerMessages: 0,
    embedZTrackerAsCharacter: false,
    sequentialPartGeneration: false,
    trackerWorldInfoPolicyMode: TrackerWorldInfoPolicyMode.INCLUDE_ALL,
    trackerWorldInfoAllowlist: [],
    schemaPreset: 'default',
    schemaPresets: {
      default: {
        name: 'Default',
        value: {
          type: 'object',
          properties: {
            time: { type: 'string' },
          },
          required: ['time'],
        },
        html: '<div></div>',
      },
    },
    debugLogging: false,
    ...overrides,
  } as any;
}

/** Builds a minimal chat array so tracker-action tests can target a specific message index. */
export function makeChat(length: number) {
  return Array.from({ length }, () => ({ original_avatar: 'avatar.png', extra: {} }));
}

/** Returns a default connection profile and lets tests override only the fields they care about. */
export function makeProfile(overrides: Record<string, unknown> = {}) {
  return {
    id: 'profile-1',
    api: 'openai',
    preset: 'preset-1',
    context: 'context-1',
    instruct: 'instruct-1',
    sysprompt: 'Profile Prompt',
    ...overrides,
  } as any;
}

/** Returns a minimal SillyTavern runtime context for tracker-action tests. */
export function makeContext(options: {
  includeSavedPromptPreset?: boolean;
  extensionSettings?: Record<string, unknown>;
  mainApi?: string;
  powerUserSettings?: Record<string, unknown>;
  getPresetManager?: (apiId?: string) => unknown;
  textCompletionProcessRequest?: AnyMock;
  textCompletionConstructPrompt?: AnyMock;
  textCompletionCreateRequestData?: AnyMock;
  textCompletionSendRequest?: AnyMock;
} = {}) {
  const savedPromptPreset = {
    getCompletionPresetByName: (name?: string) =>
      name === 'zTracker' ? { name: 'zTracker', content: 'HOST PRESET - must never reach a tracker request' } : undefined,
    getPresetList: () => ({ presets: [], preset_names: ['zTracker'] }),
  };

  const host = createSillyTavernHost({
    extensionSettings: options.extensionSettings,
    mainApi: options.mainApi,
    name1: 'Tobias',
    name2: 'Bar',
    powerUserSettings: {
      prefer_character_prompt: true,
      sysprompt: { name: 'Neutral - Chat' },
      ...(options.powerUserSettings ?? {}),
    },
    getPresetManager:
      options.getPresetManager ??
      ((apiId?: string) => (options.includeSavedPromptPreset && apiId === 'sysprompt' ? savedPromptPreset : null)),
  });

  return {
    ...host.context,
    TextCompletionService: {
      constructPrompt: options.textCompletionConstructPrompt,
      createRequestData: options.textCompletionCreateRequestData,
      processRequest:
        options.textCompletionProcessRequest ?? jest.fn(async () => ({ content: { time: '10:00:00' } })),
      sendRequest: options.textCompletionSendRequest,
    },
  } as any;
}

/** Installs the provided fake SillyTavern context on the test global. */
export function installSillyTavernContext(context: any): void {
  installSillyTavernHost(context);
}

/** Returns the standard built prompt result used by most tracker-action tests. */
export function makeBuiltPromptResult() {
  return {
    result: [
      { role: 'system', content: 'Existing system prompt' },
      { role: 'user', content: 'Prior chat message' },
    ],
  };
}

/** Returns a successful mocked generator request with configurable payload content. */
export function makeGenerateRequest(response: unknown = { content: { time: '10:00:00' } }) {
  return jest.fn((
    _request: any,
    hooks: GeneratorHooks,
  ) => {
    hooks.onStart('request-1');
    hooks.onFinish('request-1', response, null);
  });
}

/** Resets shared mocks and DOM state between tracker-action tests. */
export function resetTrackerActionTestState(): void {
  jest.clearAllMocks();
  buildPromptMock.mockReset();
  applyTrackerUpdateAndRenderMock.mockReset();
  includeZTrackerMessagesMock.mockReset();
  includeZTrackerMessagesMock.mockImplementation((messages: Array<unknown>) => [...messages]);
  normalizeTrackerGenerationConversationRolesMock.mockReset();
  normalizeTrackerGenerationConversationRolesMock.mockImplementation(normalizeTrackerGenerationConversationRolesImpl);
  renderTrackerWithDepsMock.mockReset();
  sanitizeMessagesForGenerationMock.mockReset();
  sanitizeMessagesForGenerationMock.mockImplementation(sanitizeMessagesForGenerationMockImpl);
  stEchoMock.mockReset();
  runPostGenerationScriptMock.mockReset();
  runPostGenerationScriptMock.mockImplementation(async () => undefined);
  getWorldInfosMock.mockReset();
  getWorldInfosMock.mockImplementation(async () => ({}));
  loadWorldInfoBookByNameMock.mockReset();
  loadFullWorldInfoEntriesMock.mockReset();
  scanWorldInfoMock.mockReset();
  scanWorldInfoMock.mockImplementation(async () => ({ text: '', entries: [] }));
  document.body.innerHTML = '';
  installExtensionsMenuDom();
}
