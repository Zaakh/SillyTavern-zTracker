/**
 * @jest-environment jsdom
 */

/**
 * Component test for SystemPromptSettingsSection and its zTracker system prompt library: the
 * source selector, the shared-entry editor, and the create / rename / delete handlers handed to
 * STPresetSelect. The widget is mocked so a test can invoke those handlers directly.
 */
import { jest } from '@jest/globals';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

type SelectProps = {
  items: Array<{ value: string; label: string }>;
  value?: string;
  onChange: (value?: string) => void;
  onCreate: (name: string) => { confirmed: boolean; value: { value: string; label: string } };
  onRename: (oldKey: string, newName: string) => { confirmed: boolean; value: { value: string; label: string } };
  onDelete: (key: string) => boolean;
};
let selectProps: SelectProps;

jest.unstable_mockModule('sillytavern-utils-lib/components/react', () => ({
  STPresetSelect: (props: SelectProps) => {
    selectProps = props;
    return React.createElement('div', { 'data-testid': 'preset-select' }, props.items.map((item) => item.label).join('|'));
  },
}));
const stEcho = jest.fn(async () => undefined);
jest.unstable_mockModule('sillytavern-utils-lib/config', () => ({ st_echo: stEcho }));

const { SystemPromptSettingsSection } = await import('../components/settings/SystemPromptSettingsSection.js');

type Global = { modules: any[]; systemPrompts: Record<string, { name: string; content: string }> };

function makeGlobal(): Global {
  const module = (id: string, name: string, mode: string, promptKey: string) => ({ id, name, systemPrompt: { mode, promptKey, savedName: '', content: '' } });
  return {
    modules: [module('a', 'Scene Tracker', 'library', 'scene'), module('b', 'Plot Log', 'library', 'scene'), module('c', 'Other', 'profile', '')],
    systemPrompts: { scene: { name: 'Scene Tracker', content: 'extract the scene' }, log: { name: 'Plot Log', content: 'log the plot' } },
  };
}

describe('SystemPromptSettingsSection library mode', () => {
  let root: Root | undefined;
  let container: HTMLDivElement;
  let g: Global;
  let moduleId: string;

  const flat = () => {
    const module = g.modules.find((m) => m.id === moduleId);
    return {
      modules: g.modules,
      systemPrompts: g.systemPrompts,
      trackerSystemPromptMode: module.systemPrompt.mode,
      trackerSystemPromptKey: module.systemPrompt.promptKey,
    };
  };
  const render = () =>
    act(() => {
      root!.render(
        React.createElement(SystemPromptSettingsSection, {
          settings: flat() as any,
          moduleId,
          updateGlobal: (updater: (current: any) => void) => {
            updater(g);
            render();
          },
          updateAndRefresh: (updater: (current: any) => void) => {
            const draft = flat();
            updater(draft);
            const module = g.modules.find((m) => m.id === moduleId);
            module.systemPrompt.mode = draft.trackerSystemPromptMode;
            module.systemPrompt.promptKey = draft.trackerSystemPromptKey;
            render();
          },
        }),
      );
    });
  const keyOf = (id: string) => g.modules.find((m) => m.id === id).systemPrompt.promptKey;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    g = makeGlobal();
    moduleId = 'a';
    stEcho.mockClear();
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    container.remove();
  });

  test('editing the text updates the shared entry and names the other Modules using it', () => {
    render();

    expect(container.textContent).toContain('Also used by: Plot Log');
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea.value).toBe('extract the scene');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'new text');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(g.systemPrompts.scene.content).toBe('new text');
    expect(g.systemPrompts.log.content).toBe('log the plot');
  });

  test('switching to library mode pre-selects nothing and warns until an entry with text is chosen', () => {
    moduleId = 'c';
    render();
    act(() => {
      const select = container.querySelector('select') as HTMLSelectElement;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'library');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

    expect(g.modules[2].systemPrompt.mode).toBe('library');
    expect(keyOf('c')).toBe('');
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.textContent).toContain('Select or create a system prompt');
  });

  test('create inserts an empty selected entry without copying the current text', () => {
    render();
    const result = selectProps.onCreate('Fresh');

    expect(result.value).toEqual({ value: 'fresh', label: 'Fresh' });
    expect(g.systemPrompts.fresh).toEqual({ name: 'Fresh', content: '' });
    expect(keyOf('a')).toBe('fresh');
    // The in-place edit must reach the rendered list, not just the settings object.
    expect(container.querySelector('[data-testid="preset-select"]')!.textContent).toContain('Fresh');
  });

  test('create on an empty library works and a taken name is suffixed instead of reused', () => {
    g.systemPrompts = {};
    g.modules.forEach((m) => (m.systemPrompt.promptKey = ''));
    render();

    expect(selectProps.onCreate('Fresh').value).toEqual({ value: 'fresh', label: 'Fresh' });
    expect(selectProps.onCreate('Fresh').value).toEqual({ value: 'fresh-2', label: 'Fresh (2)' });
  });

  test('rename keeps the key, so every Module keeps its selection', () => {
    render();
    const result = selectProps.onRename('scene', 'Renamed');

    expect(result.value).toEqual({ value: 'scene', label: 'Renamed' });
    expect(g.systemPrompts.scene).toEqual({ name: 'Renamed', content: 'extract the scene' });
    expect(container.querySelector('[data-testid="preset-select"]')!.textContent).toContain('Renamed');
    expect(keyOf('a')).toBe('scene');
    expect(keyOf('b')).toBe('scene');
  });

  test('rename to a name another entry already has is refused', () => {
    render();
    const result = selectProps.onRename('scene', 'Plot Log');

    expect(result.confirmed).toBe(false);
    expect(g.systemPrompts.scene.name).toBe('Scene Tracker');
  });

  test('the list starts with a visible "none selected" placeholder', () => {
    moduleId = 'c';
    g.modules[2].systemPrompt.mode = 'library';
    render();

    expect(selectProps.items[0]).toEqual({ value: '', label: '(none selected)' });
    expect(selectProps.value).toBe('');
  });

  test('delete is blocked with a warning naming the other Modules that still use the entry', () => {
    render();

    expect(selectProps.onDelete('scene')).toBe(false);
    expect(g.systemPrompts.scene).toBeDefined();
    expect(stEcho).toHaveBeenCalledWith('warning', expect.stringContaining('Plot Log'));
  });

  test('delete also clears the key remembered by a Module on another source, so it cannot reattach later', () => {
    moduleId = 'b';
    g.modules[1].systemPrompt.promptKey = 'log';
    g.modules[2].systemPrompt.promptKey = 'log';
    render();

    expect(selectProps.onDelete('log')).toBe(true);
    expect(keyOf('c')).toBe('');
  });

  test('delete of an entry only this Module uses clears its selection and ignores the neighbour auto-select', () => {
    moduleId = 'b';
    g.modules[1].systemPrompt.promptKey = 'log';
    render();

    expect(selectProps.onDelete('log')).toBe(true);
    expect(g.systemPrompts.log).toBeUndefined();
    expect(container.querySelector('[data-testid="preset-select"]')!.textContent).not.toContain('Plot Log|');
    expect(keyOf('b')).toBe('');
    // The widget then reports the neighbour as a change; it must not be selected.
    selectProps.onChange('scene');
    expect(keyOf('b')).toBe('');
    // The next real selection works again.
    selectProps.onChange('scene');
    expect(keyOf('b')).toBe('scene');
  });
});
