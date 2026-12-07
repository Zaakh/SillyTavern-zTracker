/**
 * @jest-environment jsdom
 */

import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import {
  bootExtensionForTest,
  createSillyTavernHost,
  installChatMessageDom,
  installCharacterPanelDom,
  installMessageTemplateDom,
  installSillyTavernHost,
} from '../test-utils/sillytavern-host-harness.js';

const includeZTrackerMessagesMock = jest.fn((chat: unknown[], ..._rest: unknown[]) => [...chat]);

jest.unstable_mockModule('sillytavern-utils-lib/config', () => ({
  st_echo: jest.fn(),
  selected_group: false,
}));

jest.unstable_mockModule('sillytavern-utils-lib/types/translate', () => ({
  AutoModeOptions: {
    NONE: 'none',
    RESPONSES: 'responses',
    BOTH: 'both',
    INPUT: 'input',
  },
}));

jest.unstable_mockModule('sillytavern-utils-lib/types', () => ({
  EventNames: {
    CHARACTER_MESSAGE_RENDERED: 'CHARACTER_MESSAGE_RENDERED',
    USER_MESSAGE_RENDERED: 'USER_MESSAGE_RENDERED',
    CHAT_CHANGED: 'CHAT_CHANGED',
  },
}));

jest.unstable_mockModule('../tracker.js', () => ({
  includeZTrackerMessages: includeZTrackerMessagesMock,
}));

const { initializeGlobalUI } = await import('../ui/ui-init.js');
const { createDefaultTrackerModule } = await import('../config.js');

let sharedUiInitHost: ReturnType<typeof createSillyTavernHost>;

/** Returns the narrow tracker-actions surface that ui-init depends on in these tests. */
function createUiInitActions(overrides: Record<string, unknown> = {}) {
  return {
    renderExtensionTemplates: jest.fn(async () => undefined),
    generateTracker: jest.fn(),
    editTracker: jest.fn(),
    showWorldInfoReport: jest.fn(),
    runPostGenerationScript: jest.fn(),
    deleteTracker: jest.fn(),
    generateTrackerPart: jest.fn(),
    generateTrackerArrayItem: jest.fn(),
    generateTrackerArrayItemByName: jest.fn(),
    generateTrackerArrayItemByIdentity: jest.fn(),
    generateTrackerArrayItemField: jest.fn(),
    generateTrackerArrayItemFieldByName: jest.fn(),
    generateTrackerArrayItemFieldByIdentity: jest.fn(),
    ...overrides,
  } as any;
}

function buildMessageWithPartsMenu(messageId: number, label: string): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.className = 'mes';
  wrapper.setAttribute('mesid', String(messageId));
  wrapper.innerHTML = `
    <div class="mes_ztracker">
      <details class="ztracker-parts-details">
        <summary>${label}</summary>
        <ul class="ztracker-parts-list">
          <li>item</li>
        </ul>
      </details>
    </div>
  `;
  return wrapper;
}

/** Boots ui-init with one fresh action surface so click-delegation tests can assert the active handler. */
async function initializeTrackerActionHarness(overrides: Record<string, unknown> = {}) {
  const host = createSillyTavernHost();
  const actions = createUiInitActions(overrides);

  document.body.innerHTML = '';
  installMessageTemplateDom();

  await bootExtensionForTest({
    host,
    boot: () => initializeGlobalUI({
      globalContext: host.context,
      settingsManager: {
        getSettings: jest.fn(() => ({ autoMode: 'none', includeLastXZTrackerMessages: 1 })),
      } as any,
      actions,
      renderTrackerWithDeps: () => undefined,
    }),
  });

  return { host, actions };
}

describe('initializeGlobalUI parts menu portal cleanup', () => {
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;

  beforeAll(async () => {
    // initializeGlobalUI installs document-level listeners — call it once to avoid duplicates.
    sharedUiInitHost = createSillyTavernHost();
    await bootExtensionForTest({
      host: sharedUiInitHost,
      boot: () => initializeGlobalUI({
        globalContext: sharedUiInitHost.context,
        settingsManager: {
          getSettings: jest.fn(() => ({ autoMode: 'none', includeLastXZTrackerMessages: 1 })),
        } as any,
        actions: createUiInitActions(),
        renderTrackerWithDeps: () => undefined,
      }),
    });
  });

  beforeEach(() => {
    document.body.innerHTML = '';
    includeZTrackerMessagesMock.mockClear();
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    }) as typeof requestAnimationFrame;
  });

  afterEach(() => {
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    // Reset the activePartsMenu singleton via the registered mousedown handler so tests are isolated.
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });

  test('does not keep orphaned portaled menu after tracker rerender and reopening menu', () => {
    const oldMessage = buildMessageWithPartsMenu(0, 'old');
    document.body.append(oldMessage);
    const oldDetails = oldMessage.querySelector('.ztracker-parts-details') as HTMLDetailsElement;
    oldDetails.open = true;
    oldDetails.dispatchEvent(new Event('toggle', { bubbles: true }));
    const oldPortaledList = document.querySelector('.ztracker-parts-list-portal') as HTMLElement;

    expect(document.querySelectorAll('.ztracker-parts-list-portal')).toHaveLength(1);

    oldMessage.remove();

    const newMessage = buildMessageWithPartsMenu(0, 'new');
    document.body.append(newMessage);
    const newDetails = newMessage.querySelector('.ztracker-parts-details') as HTMLDetailsElement;
    newDetails.open = true;
    newDetails.dispatchEvent(new Event('toggle', { bubbles: true }));

    expect(document.querySelectorAll('.ztracker-parts-list-portal')).toHaveLength(1);
    expect(document.body.contains(oldPortaledList)).toBe(false);
  });

  test('does not leave stale portaled menu when switching to another message parts menu', () => {
    const messageA = buildMessageWithPartsMenu(0, 'a');
    const messageB = buildMessageWithPartsMenu(1, 'b');
    document.body.append(messageA, messageB);

    const detailsA = messageA.querySelector('.ztracker-parts-details') as HTMLDetailsElement;
    const detailsB = messageB.querySelector('.ztracker-parts-details') as HTMLDetailsElement;

    detailsA.open = true;
    detailsA.dispatchEvent(new Event('toggle', { bubbles: true }));

    const oldPortaledList = document.querySelector('.ztracker-parts-list-portal') as HTMLElement;
    expect(oldPortaledList).not.toBeNull();
    expect(document.querySelectorAll('.ztracker-parts-list-portal')).toHaveLength(1);

    detailsB.open = true;
    detailsB.dispatchEvent(new Event('toggle', { bubbles: true }));

    expect(document.querySelectorAll('.ztracker-parts-list-portal')).toHaveLength(1);
    expect(oldPortaledList.classList.contains('ztracker-parts-list-portal')).toBe(false);
    expect(oldPortaledList.parentElement).not.toBe(document.body);
  });

  test('syncs the character-panel auto-mode button when the host panel appears', () => {
    jest.useFakeTimers();
    try {
      const liveHost = createSillyTavernHost({
        characterId: '0',
        characters: [{ avatar: 'alice.png', data: { extensions: {} } }],
      });
      installSillyTavernHost(liveHost.context);

      document.body.innerHTML = '';
      const { buttonRow } = installCharacterPanelDom();

      sharedUiInitHost.events.emit('CHAT_CHANGED');
      jest.advanceTimersByTime(25);

      const button = buttonRow.querySelector('#ztracker-character-auto-mode-toggle') as HTMLElement | null;
      expect(button).not.toBeNull();
      expect(button?.dataset.override).toBe('default');
      expect(button?.title).toContain("uses the Module's default setting");
    } finally {
      jest.useRealTimers();
    }
  });

  test('passes text-completion and group-chat hints to the generate interceptor', () => {
    includeZTrackerMessagesMock.mockImplementationOnce(() => [{ mes: 'group result' }]);
    const chat = [{ mes: 'hello' }];
    installSillyTavernHost(createSillyTavernHost({
      mainApi: 'textgenerationwebui',
      selected_group: 'group-1',
      name2: 'Bar',
    }).context);

    (globalThis as any).ztrackerGenerateInterceptor(chat);

    expect(includeZTrackerMessagesMock.mock.calls[0][1]).toEqual(expect.objectContaining({ includeLastXZTrackerMessages: 1 }));
    expect(includeZTrackerMessagesMock.mock.calls[0][2]).toEqual({
      preserveTextCompletionTurnAlternation: true,
      isGroupChat: true,
      assistantReplyLabel: undefined,
      moduleId: 'default',
    });
    expect(chat).toEqual([{ mes: 'group result' }]);
  });

  test('passes host-confirmed solo reply labels to the generate interceptor and replaces the chat contents', () => {
    includeZTrackerMessagesMock.mockImplementationOnce(() => [{ mes: 'solo result' }]);
    const chat = [{ mes: 'hello' }];
    installSillyTavernHost(createSillyTavernHost({
      mainApi: 'textgenerationwebui',
      selected_group: false,
      name2: 'Bar',
    }).context);

    (globalThis as any).ztrackerGenerateInterceptor(chat);

    expect(includeZTrackerMessagesMock.mock.calls[0][1]).toEqual(expect.objectContaining({ includeLastXZTrackerMessages: 1 }));
    expect(includeZTrackerMessagesMock.mock.calls[0][2]).toEqual({
      preserveTextCompletionTurnAlternation: true,
      isGroupChat: false,
      assistantReplyLabel: 'Bar',
      moduleId: 'default',
    });
    expect(chat).toEqual([{ mes: 'solo result' }]);
  });

  test('falls back to the active character name when name2 is unavailable', () => {
    includeZTrackerMessagesMock.mockImplementationOnce(() => [{ mes: 'character result' }]);
    const chat = [{ mes: 'hello' }];
    installSillyTavernHost(createSillyTavernHost({
      mainApi: 'openai',
      selected_group: false,
      name2: '',
      characterId: '0',
      characters: [{ name: 'Bar' }],
    }).context);

    (globalThis as any).ztrackerGenerateInterceptor(chat);

    expect(includeZTrackerMessagesMock.mock.calls[0][2]).toEqual({
      preserveTextCompletionTurnAlternation: false,
      isGroupChat: false,
      assistantReplyLabel: 'Bar',
      moduleId: 'default',
    });
    expect(chat).toEqual([{ mes: 'character result' }]);
  });

  test('runs enabled module injections in reverse call order so final composition follows module order', async () => {
    const host = createSillyTavernHost({ mainApi: 'openai' });
    const sceneModule = createDefaultTrackerModule({ id: 'scene', name: 'Scene', order: 0 });
    sceneModule.injection.includeLastXMessages = 1;
    sceneModule.injection.snapshotHeader = 'Scene Tracker:';
    const agendaModule = createDefaultTrackerModule({ id: 'agenda', name: 'Agenda', order: 1 });
    agendaModule.injection.includeLastXMessages = 1;
    agendaModule.injection.snapshotHeader = 'Agenda Tracker:';
    const disabledModule = createDefaultTrackerModule({ id: 'disabled', name: 'Disabled', order: 2 });
    disabledModule.enabled = false;

    await bootExtensionForTest({
      host,
      boot: () => initializeGlobalUI({
        globalContext: host.context,
        settingsManager: {
          getSettings: jest.fn(() => ({ autoMode: 'none', modules: [sceneModule, agendaModule, disabledModule] })),
        } as any,
        actions: createUiInitActions(),
        renderTrackerWithDeps: () => undefined,
      }),
    });

    const chat = [{ mes: 'hello' }];
    includeZTrackerMessagesMock.mockImplementation((nextChat: unknown[]) => [...nextChat]);

    (globalThis as any).ztrackerGenerateInterceptor(chat);

    expect(includeZTrackerMessagesMock).toHaveBeenCalledTimes(2);
    expect(includeZTrackerMessagesMock.mock.calls.map((call) => (call[2] as any).moduleId)).toEqual(['agenda', 'scene']);
    expect(includeZTrackerMessagesMock.mock.calls.map((call) => (call[1] as any).embedZTrackerSnapshotHeader)).toEqual([
      'Agenda Tracker:',
      'Scene Tracker:',
    ]);
  });

  test('delegates the World Info button to showWorldInfoReport for the owning message', async () => {
    const { actions } = await initializeTrackerActionHarness();

    installChatMessageDom(4, {
      innerHtml: `
        <div class="mes_text">Message 4</div>
        <div class="mes_ztracker">
          <div class="ztracker-world-info-button fa-solid fa-book-atlas" title="World Info used"></div>
        </div>
      `,
    });

    document.querySelector('.ztracker-world-info-button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(actions.showWorldInfoReport).toHaveBeenCalledWith(4);
  });

  test('Enter (keydown, not repeated) and Space (keyup) on the focused World Info button open the report; other keys do not', async () => {
    const { actions } = await initializeTrackerActionHarness();
    installChatMessageDom(4, {
      innerHtml: `
        <div class="mes_text">Message 4</div>
        <div class="mes_ztracker">
          <div class="ztracker-world-info-button" role="button" tabindex="0"></div>
        </div>
      `,
    });
    const button = document.querySelector('.ztracker-world-info-button')!;

    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, repeat: true }));
    button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(actions.showWorldInfoReport).toHaveBeenCalledTimes(1);
    button.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    button.dispatchEvent(new KeyboardEvent('keyup', { key: 'a', bubbles: true }));

    expect(actions.showWorldInfoReport).toHaveBeenCalledTimes(2);
    expect(actions.showWorldInfoReport).toHaveBeenCalledWith(4);
  });

  test('Run script click and Enter run the script for the owning message and Module (it reads stored data at run time)', async () => {
    const { actions } = await initializeTrackerActionHarness();
    installChatMessageDom(5, {
      innerHtml: `
        <div class="mes_text">Message 5</div>
        <div class="mes_ztracker" data-ztracker-module="agenda">
          <div class="ztracker-run-script-button" role="button" tabindex="0"></div>
        </div>
      `,
    });
    const button = document.querySelector('.ztracker-run-script-button')!;

    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(actions.runPostGenerationScript).toHaveBeenCalledTimes(2);
    expect(actions.runPostGenerationScript).toHaveBeenCalledWith(5, 'agenda');
  });

  test('delegates the tracker delete button to deleteTracker for the owning message', async () => {
    const { actions } = await initializeTrackerActionHarness();

    installChatMessageDom(7, {
      innerHtml: `
        <div class="mes_text">Message 7</div>
        <div class="mes_ztracker">
          <div class="ztracker-delete-button fa-solid fa-trash-can" title="Delete Tracker"></div>
        </div>
      `,
    });

    const deleteButton = document.querySelector('.ztracker-delete-button');
    if (!(deleteButton instanceof HTMLElement)) {
      throw new Error('Delete tracker button not found');
    }

    deleteButton.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(actions.deleteTracker).toHaveBeenCalledWith(7);
  });
});
