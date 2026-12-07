/**
 * @jest-environment jsdom
 */

import Handlebars from 'handlebars';
import { jest } from '@jest/globals';
import { createDefaultTrackerModule } from '../config.js';
import {
  renderTracker,
  getTrackerModuleRecord,
  CHAT_MESSAGE_MODULES_KEY,
  CHAT_MESSAGE_SCHEMA_VALUE_KEY,
  CHAT_MESSAGE_SCHEMA_HTML_KEY,
  CHAT_MESSAGE_PARTS_META_KEY,
  CHAT_MESSAGE_PENDING_REDACTIONS_KEY,
  TrackerContext,
} from '../tracker.js';
import { DEFAULT_MODULE_ID, EXTENSION_KEY } from '../extension-metadata.js';

describe('renderTracker', () => {
  const template = '<div class="tracker-content">{{data.time}}</div>';

  const createContext = (): TrackerContext => ({
    chat: [
      {
        extra: {
          [EXTENSION_KEY]: {
            [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { time: '10:00' },
            [CHAT_MESSAGE_SCHEMA_HTML_KEY]: template,
          },
        },
      } as any,
    ],
  });

  beforeEach(() => {
    document.body.innerHTML = '<div class="mes" mesid="0"><div class="mes_text"></div></div>';
  });

  it('renders tracker markup before the message text', () => {
    const context = createContext();
    renderTracker(0, { context, document, handlebars: Handlebars });

    const tracker = document.querySelector('.mes_ztracker');
    expect(tracker).not.toBeNull();
    expect(tracker?.querySelector('.tracker-content')?.textContent).toBe('10:00');
    expect(tracker?.querySelector('.ztracker-controls')).not.toBeNull();
  });

  it('explains in the regenerate button tooltip that data is rebuilt from scratch and replaced', () => {
    renderTracker(0, { context: createContext(), document, handlebars: Handlebars });

    const button = document.querySelector('.ztracker-regenerate-button');
    const title = button?.getAttribute('title');
    expect(title).toContain('from scratch');
    expect(title).toContain('replaced');
    expect(button?.getAttribute('aria-label')).toBe(title);
  });

  describe('World Info button', () => {
    const render = (worldInfo?: unknown) => {
      const context = createContext();
      const record = { [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { time: '10:00' }, [CHAT_MESSAGE_SCHEMA_HTML_KEY]: template, ...(worldInfo ? { worldInfo } : {}) };
      (context.chat[0].extra as any)[EXTENSION_KEY] = { [CHAT_MESSAGE_MODULES_KEY]: { [DEFAULT_MODULE_ID]: record } };
      renderTracker(0, { context, document, handlebars: Handlebars });
      return document.querySelector('.ztracker-world-info-button') as HTMLElement;
    };
    const entry = (uid: number) => ({ uid, title: 't', via: 'allowlist' as const });

    it('shows the applied count as a badge with a matching tooltip and accessible name', () => {
      const button = render({ outcome: 'applied', books: [{ book: 'B', applied: [entry(1), entry(2)], skipped: [], moreApplied: 5 }] });

      expect(button.dataset.ztrackerCount).toBe('7');
      expect(button.classList.contains('is-empty')).toBe(false);
      expect(button.title).toBe('7 World Info entries were used');
      expect(button.getAttribute('aria-label')).toBe(button.title);
      expect(button.getAttribute('role')).toBe('button');
      expect(button.tabIndex).toBe(0);
    });

    it('reads as a lower bound when books were omitted', () => {
      const button = render({ outcome: 'applied', books: [{ book: 'B', applied: [entry(1)], skipped: [] }], moreBooks: 3 });

      expect(button.dataset.ztrackerCount).toBe('1+');
      expect(button.title).toBe('1 or more World Info entries were used');
    });

    it.each([
      ['none-matched', 'No World Info matched'],
      ['excluded', 'World Info excluded for this tracker'],
      ['scan-unavailable', 'World Info scan unavailable'],
    ])('looks inactive without a badge for %s but stays a usable button', (outcome, hint) => {
      const button = render({ outcome, books: [] });

      expect(button.classList.contains('is-empty')).toBe(true);
      expect(button.hasAttribute('data-ztracker-count')).toBe(false);
      expect(button.title).toBe(hint);
      expect(button.tabIndex).toBe(0);
    });

    it('looks inactive and says not recorded without a stored record', () => {
      const button = render();

      expect(button.classList.contains('is-empty')).toBe(true);
      expect(button.title).toBe('World Info used: not recorded');
    });
  });

  it('renders one labeled tracker block per module in module order', () => {
    const agendaModule = createDefaultTrackerModule({ id: 'agenda', name: 'Agenda', order: 0 });
    const defaultModule = createDefaultTrackerModule({ id: DEFAULT_MODULE_ID, name: 'Scene', order: 1 });
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_MODULES_KEY]: {
                [DEFAULT_MODULE_ID]: {
                  [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { time: '10:00' },
                  [CHAT_MESSAGE_SCHEMA_HTML_KEY]: '<div class="scene-content">{{data.time}}</div>',
                },
                agenda: {
                  [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { task: 'Find the exit' },
                  [CHAT_MESSAGE_SCHEMA_HTML_KEY]: '<div class="agenda-content">{{data.task}}</div>',
                },
              },
            },
          },
        } as any,
      ],
    };

    renderTracker(0, {
      context,
      document,
      handlebars: Handlebars,
      settings: { modules: [defaultModule, agendaModule] } as any,
    });

    const trackers = Array.from(document.querySelectorAll('.mes_ztracker')) as HTMLElement[];
    expect(trackers).toHaveLength(2);
    expect(trackers.map((tracker) => tracker.dataset.ztrackerModule)).toEqual(['agenda', DEFAULT_MODULE_ID]);
    expect(trackers.map((tracker) => tracker.querySelector('.ztracker-module-label')?.textContent)).toEqual(['Agenda', 'Scene']);
    expect(trackers[0].querySelector('.agenda-content')?.textContent).toBe('Find the exit');
    expect(trackers[1].querySelector('.scene-content')?.textContent).toBe('10:00');
    trackers.forEach((tracker) => {
      expect(tracker.querySelector('.ztracker-regenerate-button')?.getAttribute('title')).toContain('from scratch');
    });
  });

  it('isolates one module render failure without dropping other modules', () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const brokenModule = createDefaultTrackerModule({ id: 'broken', name: 'Broken', order: 0 });
    const defaultModule = createDefaultTrackerModule({ id: DEFAULT_MODULE_ID, name: 'Scene', order: 1 });
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_MODULES_KEY]: {
                broken: {
                  [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { time: '10:00' },
                  [CHAT_MESSAGE_SCHEMA_HTML_KEY]: '<div>{{data.missing.value}}</div>',
                },
                [DEFAULT_MODULE_ID]: {
                  [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { time: '10:00' },
                  [CHAT_MESSAGE_SCHEMA_HTML_KEY]: '<div class="scene-content">{{data.time}}</div>',
                },
              },
            },
          },
        } as any,
      ],
    };

    renderTracker(0, {
      context,
      document,
      handlebars: Handlebars,
      settings: { modules: [brokenModule, defaultModule] } as any,
    });

    const trackers = Array.from(document.querySelectorAll('.mes_ztracker')) as HTMLElement[];
    expect(trackers).toHaveLength(1);
    expect(trackers[0].dataset.ztrackerModule).toBe(DEFAULT_MODULE_ID);
    expect(trackers[0].querySelector('.scene-content')?.textContent).toBe('10:00');
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining('Error rendering zTracker module broken'),
      expect.any(Error),
    );
    consoleErrorSpy.mockRestore();
  });

  it('labels the stored block of an Off module with its name, not its id', () => {
    const offModule = createDefaultTrackerModule({ id: 'agenda', name: 'Agenda', order: 0 });
    offModule.enabled = false;
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_MODULES_KEY]: {
                agenda: {
                  [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { task: 'Find the exit' },
                  [CHAT_MESSAGE_SCHEMA_HTML_KEY]: '<div class="agenda-content">{{data.task}}</div>',
                },
              },
            },
          },
        } as any,
      ],
    };

    renderTracker(0, { context, document, handlebars: Handlebars, settings: { modules: [offModule] } as any });

    expect(document.querySelector('.ztracker-module-label')?.textContent).toBe('Agenda');
  });

  it('re-renders one module block without replacing other module blocks', () => {
    const agendaModule = createDefaultTrackerModule({ id: 'agenda', name: 'Agenda', order: 0 });
    const defaultModule = createDefaultTrackerModule({ id: DEFAULT_MODULE_ID, name: 'Scene', order: 1 });
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_MODULES_KEY]: {
                agenda: {
                  [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { task: 'Find the exit' },
                  [CHAT_MESSAGE_SCHEMA_HTML_KEY]: '<div class="agenda-content">{{data.task}}</div>',
                },
                [DEFAULT_MODULE_ID]: {
                  [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { time: '10:00' },
                  [CHAT_MESSAGE_SCHEMA_HTML_KEY]: '<div class="scene-content">{{data.time}}</div>',
                },
              },
            },
          },
        } as any,
      ],
    };
    const settings = { modules: [agendaModule, defaultModule] } as any;

    renderTracker(0, { context, document, handlebars: Handlebars, settings });
    const originalAgendaBlock = document.querySelector('.mes_ztracker[data-ztracker-module="agenda"]');
    const originalDefaultBlock = document.querySelector(`.mes_ztracker[data-ztracker-module="${DEFAULT_MODULE_ID}"]`);

    context.chat[0].extra![EXTENSION_KEY][CHAT_MESSAGE_MODULES_KEY].agenda[CHAT_MESSAGE_SCHEMA_VALUE_KEY] = {
      task: 'Open the gate',
    };
    renderTracker(0, { context, document, handlebars: Handlebars, settings, moduleId: 'agenda' });

    const nextAgendaBlock = document.querySelector('.mes_ztracker[data-ztracker-module="agenda"]');
    const nextDefaultBlock = document.querySelector(`.mes_ztracker[data-ztracker-module="${DEFAULT_MODULE_ID}"]`);
    const trackers = Array.from(document.querySelectorAll('.mes_ztracker')) as HTMLElement[];

    expect(nextAgendaBlock).not.toBe(originalAgendaBlock);
    expect(nextAgendaBlock?.querySelector('.agenda-content')?.textContent).toBe('Open the gate');
    expect(nextDefaultBlock).toBe(originalDefaultBlock);
    expect(trackers.map((tracker) => tracker.dataset.ztrackerModule)).toEqual(['agenda', DEFAULT_MODULE_ID]);
  });

  it('wraps legacy tracker data under the default module while rendering', () => {
    const context = createContext();

    renderTracker(0, { context, document, handlebars: Handlebars });
    const migratedRecord = context.chat[0].extra?.[EXTENSION_KEY]?.[CHAT_MESSAGE_MODULES_KEY]?.[DEFAULT_MODULE_ID];
    renderTracker(0, { context, document, handlebars: Handlebars });

    expect(context.chat[0].extra?.[EXTENSION_KEY]?.[CHAT_MESSAGE_MODULES_KEY]?.[DEFAULT_MODULE_ID]).toBe(migratedRecord);
    expect(migratedRecord).toEqual(
      expect.objectContaining({
        [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { time: '10:00' },
        [CHAT_MESSAGE_SCHEMA_HTML_KEY]: template,
      }),
    );
  });

  it('escapes tracker values instead of rendering them as live HTML', () => {
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: { time: '<img src=x onerror="alert(1)">' },
              [CHAT_MESSAGE_SCHEMA_HTML_KEY]: template,
            },
          },
        } as any,
      ],
    };

    renderTracker(0, { context, document, handlebars: Handlebars });

    const tracker = document.querySelector('.mes_ztracker');
    expect(tracker?.querySelector('.tracker-content')?.textContent).toBe('<img src=x onerror="alert(1)">');
    expect(tracker?.querySelector('.tracker-content img')).toBeNull();
  });

  it('renders one clickable entry per array item in the parts menu', () => {
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: {
                time: '10:00',
                charactersPresent: ['Alice', 'Bob'],
              },
              [CHAT_MESSAGE_SCHEMA_HTML_KEY]: template,
            },
          },
        } as any,
      ],
    };

    renderTracker(0, { context, document, handlebars: Handlebars });

    const items = Array.from(
      document.querySelectorAll('.ztracker-array-item-regenerate-button[data-ztracker-part="charactersPresent"]'),
    ).map((el) => (el as HTMLElement).textContent);

    expect(items).toEqual(['Alice', 'Bob']);
  });

  it('renders per-field regeneration buttons for object array items', () => {
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: {
                time: '10:00',
                characters: [
                  { name: 'Alice', outfit: 'o1', hair: 'h1' },
                  { name: 'Bob', outfit: 'o2', hair: 'h2' },
                ],
              },
              [CHAT_MESSAGE_SCHEMA_HTML_KEY]: template,
              [CHAT_MESSAGE_PARTS_META_KEY]: {
                characters: { idKey: 'name', fields: ['outfit'] },
              },
            },
          },
        } as any,
      ],
    };

    renderTracker(0, { context, document, handlebars: Handlebars });

    const outfitButtons = Array.from(
      document.querySelectorAll(
        '.ztracker-array-item-field-regenerate-button[data-ztracker-part="characters"][data-ztracker-field="outfit"]',
      ),
    ).map((el) => (el as HTMLElement).textContent);

    expect(outfitButtons).toEqual(['outfit', 'outfit']);
  });

  it('does not render required as a per-field regeneration button from stale partsMeta or item keys', () => {
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: {
                time: '10:00',
                characters: [{ name: 'Alice', outfit: 'o1', required: ['outfit'] }],
              },
              [CHAT_MESSAGE_SCHEMA_HTML_KEY]: template,
              [CHAT_MESSAGE_PARTS_META_KEY]: {
                characters: { idKey: 'name', fields: ['required', 'outfit'] },
              },
            },
          },
        } as any,
      ],
    };

    renderTracker(0, { context, document, handlebars: Handlebars });

    const fieldButtons = Array.from(
      document.querySelectorAll('.ztracker-array-item-field-regenerate-button[data-ztracker-part="characters"]'),
    ).map((el) => (el as HTMLElement).textContent);

    expect(fieldButtons).toEqual(['outfit']);
    expect(fieldButtons).not.toContain('required');
  });

  it('renders per-field regeneration buttons without partsMeta (fallback from item keys)', () => {
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: {
                time: '10:00',
                characters: [
                  { name: 'Alice', outfit: 'o1', hair: 'h1' },
                  { name: 'Bob', outfit: 'o2', hair: 'h2' },
                ],
              },
              [CHAT_MESSAGE_SCHEMA_HTML_KEY]: template,
            },
          },
        } as any,
      ],
    };

    renderTracker(0, { context, document, handlebars: Handlebars });

    const fieldButtons = Array.from(
      document.querySelectorAll('.ztracker-array-item-field-regenerate-button[data-ztracker-part="characters"]'),
    ).map((el) => (el as HTMLElement).textContent);

    // Sorted fallback field list should include both keys for each item.
    expect(fieldButtons).toEqual(['hair', 'outfit', 'hair', 'outfit']);
  });

  it('removes previous tracker markup when data has been cleared', () => {
    const context = createContext();
    renderTracker(0, { context, document, handlebars: Handlebars });

    delete context.chat[0].extra?.[EXTENSION_KEY]?.[CHAT_MESSAGE_MODULES_KEY]?.[DEFAULT_MODULE_ID]?.[
      CHAT_MESSAGE_SCHEMA_VALUE_KEY
    ];
    renderTracker(0, { context, document, handlebars: Handlebars });

    expect(document.querySelector('.mes_ztracker')).toBeNull();
  });

  it('renders the cleanup control and persisted pending-redaction markers', () => {
    const context: TrackerContext = {
      chat: [
        {
          extra: {
            [EXTENSION_KEY]: {
              [CHAT_MESSAGE_SCHEMA_VALUE_KEY]: {
                time: '10:00',
                charactersPresent: [''],
              },
              [CHAT_MESSAGE_SCHEMA_HTML_KEY]: template,
              [CHAT_MESSAGE_PENDING_REDACTIONS_KEY]: {
                version: 1,
                targets: [
                  { kind: 'part', partKey: 'charactersPresent' },
                  { kind: 'array-item', partKey: 'charactersPresent', index: 0, displayLabel: 'Alice' },
                ],
              },
            },
          },
        } as any,
      ],
    };

    renderTracker(0, { context, document, handlebars: Handlebars });

    expect(document.querySelector('.ztracker-cleanup-button')).not.toBeNull();
    expect(document.querySelector('.ztracker-pending-redactions-status')?.textContent).toContain('2 tracker targets cleared');
    expect(
      document
        .querySelector('.ztracker-part-regenerate-button[data-ztracker-part="charactersPresent"]')
        ?.classList.contains('is-pending-redaction'),
    ).toBe(true);
    expect(document.querySelector('.ztracker-array-item-regenerate-button')?.textContent).toBe('Alice');
  });

  describe('after-generation script', () => {
    const imgTemplate = '{{#if scriptResult}}<img class="out" src="{{scriptResult}}">{{/if}}<i>{{scriptResult}}</i>';
    const render = (scriptResult: string | undefined, script?: { script: string; enabled: boolean }) => {
      const context: any = createContext();
      const record = context.chat[0].extra[EXTENSION_KEY];
      record[CHAT_MESSAGE_SCHEMA_HTML_KEY] = imgTemplate;
      // Legacy-shaped records only migrate known keys, so write the result onto the migrated per-Module record.
      if (scriptResult !== undefined) getTrackerModuleRecord(context.chat[0], DEFAULT_MODULE_ID)!.scriptResult = scriptResult;
      const module = { ...createDefaultTrackerModule({ id: DEFAULT_MODULE_ID, name: 'Scene' }), postGenerationScript: script };
      renderTracker(0, { context, document, handlebars: Handlebars, settings: { modules: [module] } as any });
    };

    it('renders a strict template with no result', () => {
      render(undefined);
      expect(document.querySelector('.mes_ztracker i')?.textContent).toBe('');
      expect(document.querySelector('.out')).toBeNull();
    });

    it('renders a safe result as an image and drops an unsafe one', () => {
      render('user/images/a.png');
      expect(document.querySelector('.out')?.getAttribute('src')).toBe('user/images/a.png');
      render('https://other.example/x.png');
      expect(document.querySelector('.out')).toBeNull();
    });

    it('spins the Run script control while the injected predicate reports a running script', () => {
      const context: any = createContext();
      const module = { ...createDefaultTrackerModule({ id: DEFAULT_MODULE_ID, name: 'Scene' }), postGenerationScript: { script: '/echo', enabled: true } };
      renderTracker(0, { context, document, handlebars: Handlebars, settings: { modules: [module] } as any, isScriptRunning: () => true });
      expect(document.querySelector('.ztracker-run-script-button')?.classList.contains('spinning')).toBe(true);
    });

    it('shows the Run script control only for an enabled, non-empty script', () => {
      const has = () => document.querySelector('.ztracker-run-script-button') !== null;
      render(undefined, { script: '/echo hi', enabled: true });
      expect(has()).toBe(true);
      render(undefined, { script: '/echo hi', enabled: false });
      expect(has()).toBe(false);
      render(undefined, { script: '  ', enabled: true });
      expect(has()).toBe(false);
      render(undefined);
      expect(has()).toBe(false);
    });
  });
});
