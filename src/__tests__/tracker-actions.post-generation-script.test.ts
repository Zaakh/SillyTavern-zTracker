/**
 * @jest-environment jsdom
 */

import { jest } from '@jest/globals';
import {
  applyTrackerUpdateAndRenderMock,
  buildPromptMock,
  createTrackerActions,
  installSillyTavernContext,
  makeBuiltPromptResult,
  makeContext,
  makeGenerateRequest,
  makeProfile,
  makeSettings,
  renderTrackerWithDepsMock,
  resetTrackerActionTestState,
  runPostGenerationScriptMock,
  TEST_IMPORT_META_URL,
} from '../test-utils/tracker-actions-test-helpers.js';

describe('after-generation script trigger', () => {
  const originalStructuredClone = globalThis.structuredClone;

  beforeEach(() => {
    resetTrackerActionTestState();
    globalThis.structuredClone = originalStructuredClone ?? ((value: unknown) => JSON.parse(JSON.stringify(value)));
    installSillyTavernContext(makeContext({ includeSavedPromptPreset: true }));
    buildPromptMock.mockResolvedValue(makeBuiltPromptResult());
    applyTrackerUpdateAndRenderMock.mockImplementation(() => undefined);
  });

  afterEach(() => {
    globalThis.structuredClone = originalStructuredClone;
  });

  const makeActions = (generateRequest: any) =>
    createTrackerActions({
      globalContext: {
        chat: [{ original_avatar: 'avatar.png', extra: {} }],
        saveChat: async () => undefined,
        extensionSettings: { connectionManager: { profiles: [makeProfile()] } },
        CONNECT_API_MAP: { openai: { selected: 'openai' } },
      },
      settingsManager: { getSettings: () => makeSettings() } as any,
      generator: { generateRequest, abortRequest: jest.fn() } as any,
      pendingRequests: new Map(),
      renderTrackerWithDeps: renderTrackerWithDepsMock,
      importMetaUrl: TEST_IMPORT_META_URL,
    });

  test('a successful generation starts exactly one run and does not wait for it', async () => {
    runPostGenerationScriptMock.mockImplementation(() => new Promise<undefined>(() => undefined)); // never settles
    const actions = makeActions(makeGenerateRequest());

    await expect(actions.generateTracker(0)).resolves.toBe(true);

    expect(runPostGenerationScriptMock).toHaveBeenCalledTimes(1);
    expect(runPostGenerationScriptMock).toHaveBeenCalledWith(expect.objectContaining({ messageId: 0, moduleId: 'default', trigger: 'generation' }));
  });

  test('a failed generation starts no run', async () => {
    const failing = jest.fn((_request: unknown, hooks: any) => {
      hooks.onStart('r');
      hooks.onFinish('r', { content: {} }, null);
    });
    const actions = makeActions(failing);

    await expect(actions.generateTracker(0)).resolves.toBe(false);

    expect(runPostGenerationScriptMock).not.toHaveBeenCalled();
  });

  test('the manual action runs the script for the given message and Module', async () => {
    const actions = makeActions(makeGenerateRequest());
    await actions.runPostGenerationScript(2, 'agenda');
    expect(runPostGenerationScriptMock).toHaveBeenCalledWith(expect.objectContaining({ messageId: 2, moduleId: 'agenda', trigger: 'manual' }));
  });
});
