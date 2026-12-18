/**
 * @jest-environment jsdom
 */

// A Module run waits for in-flight runs whose snapshots it reads (chained targets, own earlier messages).
import { jest } from '@jest/globals';
import {
  type AnyMock,
  applyTrackerUpdateAndRenderMock,
  buildPromptMock,
  createTrackerActions,
  createTrackerModuleFromLegacySettings,
  installSillyTavernContext,
  makeBuiltPromptResult,
  makeContext,
  makeProfile,
  makeSettings,
  renderTrackerWithDepsMock,
  resetTrackerActionTestState,
  TEST_IMPORT_META_URL,
} from '../test-utils/tracker-actions-test-helpers.js';

const trackerPartsModule = await import('../tracker-parts.js');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

type Include = Array<{ target: string; count: number }>;

/** Builds actions over a chat where every generator request stays in flight until the test finishes it. */
function setup(includes: Record<string, Include>, chatLength = 2) {
  const chatId = { value: 'chat-1' };
  installSillyTavernContext({ ...makeContext({ includeSavedPromptPreset: true }), getCurrentChatId: () => chatId.value });
  buildPromptMock.mockImplementation(async () => makeBuiltPromptResult());
  // The mocked store reads byId, so a finished run must write there for later reads to see it.
  applyTrackerUpdateAndRenderMock.mockImplementation((message: any, opts: any) => {
    message.extra.zTracker = { byId: { ...message.extra.zTracker?.byId, [opts.moduleId]: { schemaValue: opts.trackerData } } };
    return () => undefined;
  });

  const requests: Array<{ finish: (ok?: boolean, time?: string) => void }> = [];
  const generator = {
    generateRequest: jest.fn((_request: any, hooks: any) => {
      const id = `request-${requests.length}`;
      hooks.onStart(id);
      requests.push({
        finish: (ok = true, time = '10:00:00') => hooks.onFinish(id, ok ? { content: { time } } : undefined, ok ? null : new Error('boom')),
      });
    }),
    abortRequest: jest.fn(),
  };
  const modules = ['A', 'B', 'C'].map((id, order) => {
    const module = createTrackerModuleFromLegacySettings(makeSettings(), { id, name: `Module ${id}`, order });
    module.generation.includeModules = [{ target: 'self', count: 0 }, ...(includes[id] ?? [])];
    return module;
  });
  const chat: any[] = Array.from({ length: chatLength }, () => ({ original_avatar: 'avatar.png', extra: {} }));
  const actions = createTrackerActions({
    globalContext: {
      chat,
      saveChat: async () => undefined,
      extensionSettings: { connectionManager: { profiles: [makeProfile()] } },
      CONNECT_API_MAP: { openai: { selected: 'openai' } },
    },
    settingsManager: { getSettings: () => makeSettings({ modules }) } as any,
    generator: generator as any,
    pendingRequests: new Map(),
    renderTrackerWithDeps: renderTrackerWithDepsMock,
    importMetaUrl: TEST_IMPORT_META_URL,
  });
  return { actions, chat, chatId, requests, generator, modules };
}

describe('Module runs wait for in-flight runs they read from', () => {
  beforeEach(() => resetTrackerActionTestState());

  test('B waits for A on the same message, then runs', async () => {
    const { actions, requests } = setup({ B: [{ target: 'A', count: 1 }] });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();

    expect(buildPromptMock).toHaveBeenCalledTimes(1); // only A has built a prompt
    requests[0].finish();
    await a;
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2);
    requests[1].finish();
    await expect(b).resolves.toBe(true);
  });

  test('waits for a chained target running on an earlier message', async () => {
    const { actions, requests } = setup({ B: [{ target: 'A', count: 1 }] });
    const a = actions.generateTracker(0, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(1);

    requests[0].finish();
    await a;
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2);
    requests[1].finish();
    await b;
  });

  test('waits for both targets even when they finish in reverse order', async () => {
    const { actions, requests } = setup({ C: [{ target: 'A', count: 1 }, { target: 'B', count: 1 }] });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    const c = actions.generateTracker(1, { moduleId: 'C' });
    await flush();

    requests[1].finish(); // B first
    await b;
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2); // C still waiting for A
    requests[0].finish();
    await a;
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(3);
    requests[2].finish();
    await c;
  });

  test('waits for its own Module on an earlier message', async () => {
    const { actions, requests, modules } = setup({});
    modules.find((m) => m.id === 'B')!.generation.includeModules = [{ target: 'self', count: 1 }];

    const first = actions.generateTracker(0, { moduleId: 'B' });
    await flush();
    const second = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(1);
    requests[0].finish();
    await first;
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2);
    requests[1].finish();
    await second;
  });

  test.each([
    ['zero-count entry', [{ target: 'A', count: 0 }]],
    ['no entry', []],
  ])('does not wait for a %s', async (_label, include) => {
    const { actions, requests } = setup({ B: include as Include });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2);
    requests.forEach((r) => r.finish());
    await Promise.all([a, b]);
  });

  test('does not wait for a chained run that started after it', async () => {
    const { actions, requests } = setup({ B: [{ target: 'A', count: 1 }] });
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2);
    requests.forEach((r) => r.finish());
    await Promise.all([a, b]);
  });

  test('does not wait for a run started in another chat', async () => {
    const { actions, chatId, requests } = setup({ B: [{ target: 'A', count: 1 }] });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    chatId.value = 'chat-2';
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2);
    requests.forEach((r) => r.finish());
    await Promise.all([a, b]);
  });

  test('continues with stored data when the awaited run fails', async () => {
    const { actions, requests } = setup({ B: [{ target: 'A', count: 1 }] });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    requests[0].finish(false);
    await a;
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2);
    requests[1].finish();
    await expect(b).resolves.toBe(true);
  });
});

describe('a waiting run ends safely', () => {
  beforeEach(() => resetTrackerActionTestState());

  test('cancel while waiting sends no request, writes nothing and leaves the awaited run alone', async () => {
    const { actions, requests, generator } = setup({ B: [{ target: 'A', count: 1 }] });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();

    expect(actions.cancelTracker(1, 'B')).toBe(true);
    await expect(b).resolves.toBe(false);
    expect(generator.generateRequest).toHaveBeenCalledTimes(1);
    expect(generator.abortRequest).not.toHaveBeenCalled();

    requests[0].finish();
    await expect(a).resolves.toBe(true);
    expect(applyTrackerUpdateAndRenderMock).toHaveBeenCalledTimes(1);
    expect(applyTrackerUpdateAndRenderMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ moduleId: 'A' }));
  });

  test('clicking regenerate again cancels the waiting run', async () => {
    const { actions, requests, generator } = setup({ B: [{ target: 'A', count: 1 }] });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();

    await expect(actions.generateTracker(1, { moduleId: 'B' })).resolves.toBe(false); // toggle
    await expect(b).resolves.toBe(false);
    expect(generator.generateRequest).toHaveBeenCalledTimes(1);
    requests[0].finish();
    await a;
  });

  test('switching chat during the wait sends no request and writes nothing', async () => {
    const { actions, chatId, requests, generator } = setup({ B: [{ target: 'A', count: 1 }] });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();

    chatId.value = 'chat-2';
    requests[0].finish();
    await a;
    await expect(b).resolves.toBe(false);
    expect(generator.generateRequest).toHaveBeenCalledTimes(1);
    expect(applyTrackerUpdateAndRenderMock).toHaveBeenCalledTimes(1); // A's own write only
  });

  test('deleting an earlier message during the wait sends no request and writes nothing', async () => {
    const { actions, chat, requests, generator } = setup({ B: [{ target: 'A', count: 1 }] });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();

    chat.splice(0, 1); // message 1 shifts to index 0
    requests[0].finish();
    await a;
    await expect(b).resolves.toBe(false);
    expect(generator.generateRequest).toHaveBeenCalledTimes(1);
    expect(applyTrackerUpdateAndRenderMock).toHaveBeenCalledTimes(1); // A's own write only
  });
});

describe('badge phase while waiting', () => {
  beforeEach(() => resetTrackerActionTestState());

  test('shows "waiting for <Module>" and then continues to the model without recreating the badge', async () => {
    const { actions, requests } = setup({ B: [{ target: 'A', count: 1 }] });
    document.body.innerHTML = '<div class="mes" mesid="1"><div class="mes_block"></div></div>';
    const phases = () => [...document.querySelectorAll('.ztracker-full-tracker-status .ztracker-message-status-phase')].map((el) => el.textContent);

    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    expect(phases()).toContain('waiting for Module A');

    requests[0].finish();
    await a;
    await flush();
    expect(phases()).not.toContain('waiting for Module A');
    expect(phases()).toContain('waiting for the model');
    requests[1].finish();
    await b;
  });
});

describe('chained data and dormant entries', () => {
  beforeEach(() => resetTrackerActionTestState());

  test('B\'s request carries A\'s newly stored snapshot', async () => {
    const { actions, requests, generator } = setup({ B: [{ target: 'A', count: 1 }] });
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    requests[0].finish(true, 'A-FRESH-SNAPSHOT');
    await a;
    await flush();
    requests[1].finish();
    await b;
    expect(JSON.stringify(generator.generateRequest.mock.calls[1][0])).toContain('A-FRESH-SNAPSHOT');
  });

  test('does not wait for a dormant (disabled) chained target', async () => {
    const { actions, requests, modules } = setup({ B: [{ target: 'A', count: 1 }] });
    modules[0].enabled = false;
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2);
    requests.forEach((r) => r.finish());
    await Promise.all([a, b]);
  });

  test('a hold-owned run waits too, without showing a badge', async () => {
    const { actions, requests } = setup({ B: [{ target: 'A', count: 1 }] });
    document.body.innerHTML = '<div class="mes" mesid="1"><div class="mes_block"></div></div>';
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B', ownedByHold: true });
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.ztracker-full-tracker-status')).toHaveLength(1); // A's badge only
    requests[0].finish();
    await a;
    await flush();
    requests[1].finish();
    await b;
  });
});

describe('context-menu regeneration', () => {
  const originalCss = globalThis.CSS;
  const menuPhases = () =>
    [...document.querySelectorAll('.ztracker-context-menu-status .ztracker-message-status-phase')].map((el) => el.textContent);

  /** Message 1 carries a stored tracker for B so a part regeneration of B has something to build on. */
  function menuSetup() {
    const env = setup({ B: [{ target: 'A', count: 1 }] });
    env.chat[1].extra.zTracker = { byId: { B: { schemaValue: { time: 'old' } } } };
    document.body.innerHTML =
      '<div id="extensionsMenu"></div><div class="mes" mesid="1"><div class="ztracker-part-regenerate-button" data-ztracker-part="time"></div></div>';
    return env;
  }

  beforeEach(() => {
    resetTrackerActionTestState();
    globalThis.CSS = originalCss ?? ({ escape: (value: string) => value } as typeof CSS);
    (trackerPartsModule.buildTopLevelPartSchema as AnyMock).mockReturnValue({
      type: 'object',
      properties: { time: { type: 'string' } },
      required: ['time'],
    });
    (trackerPartsModule.mergeTrackerPart as AnyMock).mockImplementation((current, partKey, response) => ({
      ...(current ?? {}),
      [partKey]: response?.[partKey] ?? response,
    }));
  });

  afterEach(() => {
    globalThis.CSS = originalCss;
  });

  test('a part regeneration of B waits for A and builds on B\'s latest stored tracker', async () => {
    const { actions, chat, requests } = menuSetup();
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const pending = actions.generateTrackerPart(1, 'time', 'B');
    await flush();

    expect(menuPhases()).toContain('waiting for Module A');
    expect(requests).toHaveLength(1);
    chat[1].extra.zTracker.byId.B.schemaValue = { time: 'new' }; // stored tracker changes during the wait
    requests[0].finish();
    await a;
    await flush();

    expect(menuPhases()).toContain('waiting for the model');
    expect((trackerPartsModule.redactTrackerPartValue as AnyMock).mock.calls.at(-1)?.[0]).toEqual({ time: 'new' });
    requests[1].finish();
    await pending;
  });

  test('a full run of B waits for a part regeneration of A', async () => {
    const { actions, chat, requests } = menuSetup();
    chat[1].extra.zTracker.byId.A = { schemaValue: { time: 'old' } };
    const part = actions.generateTrackerPart(1, 'time', 'A');
    await flush();
    const b = actions.generateTracker(1, { moduleId: 'B' });
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(1);

    requests[0].finish();
    await part;
    await flush();
    expect(buildPromptMock).toHaveBeenCalledTimes(2);
    requests[1].finish();
    await b;
  });

  test('cancelling a waiting part regeneration from its badge sends nothing and leaves A running', async () => {
    const { actions, requests, generator } = menuSetup();
    const a = actions.generateTracker(1, { moduleId: 'A' });
    await flush();
    const pending = actions.generateTrackerPart(1, 'time', 'B');
    await flush();

    (document.querySelector('.ztracker-context-menu-status .ztracker-message-status-cancel') as HTMLElement).click();
    await expect(pending).resolves.toBe(false);
    expect(generator.generateRequest).toHaveBeenCalledTimes(1);
    requests[0].finish();
    await expect(a).resolves.toBe(true);
  });

  test('cancelling while still preparing (no wait) sends no request and writes nothing', async () => {
    const { actions, generator } = menuSetup();
    let resolvePrompt: (value: ReturnType<typeof makeBuiltPromptResult>) => void = () => undefined;
    buildPromptMock.mockImplementation(() => new Promise((resolve) => (resolvePrompt = resolve)) as any);

    const pending = actions.generateTrackerPart(1, 'time', 'B');
    await flush();
    expect(actions.cancelTracker(1, 'B')).toBe(true);
    resolvePrompt(makeBuiltPromptResult());

    await expect(pending).resolves.toBe(false);
    expect(generator.generateRequest).not.toHaveBeenCalled();
    expect(applyTrackerUpdateAndRenderMock).not.toHaveBeenCalled();
  });
});
