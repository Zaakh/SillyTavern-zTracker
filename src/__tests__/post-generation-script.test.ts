/**
 * @jest-environment jsdom
 */

import { jest } from '@jest/globals';

import { buildScriptVariables, runPostGenerationScript, isScriptRunning } from '../post-generation-script.js';
import { toSafeScriptResultUrl } from '../tracker.js';

const stEcho = jest.fn((_level: string, _message: string) => undefined);

describe('buildScriptVariables', () => {
  test('flattens leaves to dotted names, keeps arrays as JSON, stringifies everything', () => {
    const vars = buildScriptVariables(3, { id: 'm', name: 'M' }, {
      imagePrompt: 'a | b {{x}} /sd',
      permanent: { name: 'Mira', age: 7, ok: true },
      tags: ['a', 'b'],
    });
    expect(vars.ztracker_message_id).toBe('3');
    expect(vars.ztracker_module_id).toBe('m');
    expect(vars.ztracker_module_name).toBe('M');
    expect(JSON.parse(vars.ztracker_data).permanent.name).toBe('Mira');
    expect(vars['data.imagePrompt']).toBe('a | b {{x}} /sd');
    expect(vars['data.permanent.age']).toBe('7');
    expect(vars['data.permanent.ok']).toBe('true');
    expect(vars['data.tags']).toBe('["a","b"]');
    expect(vars['data.tags.0']).toBe('a');
  });
});

describe('toSafeScriptResultUrl', () => {
  const origin = globalThis.location.origin;
  test.each([
    ['user/images/a.png', 'user/images/a.png'],
    ['/user/images/a.png', '/user/images/a.png'],
    [`${origin}/x.png`, `${origin}/x.png`],
    ['https://other.example/x.png', ''],
    ['//other.example/x', ''],
    ['javascript:alert(1)', ''],
    ['data:image/png;base64,AAAA', ''],
    ['', ''],
  ])('%s -> %s', (input, expected) => {
    expect(toSafeScriptResultUrl(input)).toBe(expected);
  });
});

describe('runPostGenerationScript', () => {
  const makeEnv = (execute: () => Promise<any>, script = '/sd quiet=true x') => {
    const letVariable = jest.fn();
    const message: any = { extra: { zTracker: { byId: { m: { value: { a: 1 }, scriptResult: 'old.png' } } } } };
    const ctx: any = {
      chatId: 'c1',
      chat: [message],
      saveChat: jest.fn(async () => undefined),
      SlashCommandParser: class {
        parse() {
          return { scope: { letVariable }, execute };
        }
      },
    };
    (globalThis as any).SillyTavern = { getContext: () => ctx };
    const settingsManager: any = {
      getSettings: () => ({ modules: [{ id: 'm', name: 'Mod', postGenerationScript: { script, enabled: true } }] }),
    };
    const render = jest.fn();
    return { ctx, message, letVariable, settingsManager, render, run: () => runPostGenerationScript({ messageId: 0, moduleId: 'm', settingsManager, render, notifyError: (m) => stEcho('error', m) }) };
  };
  const stored = (message: any) => message.extra.zTracker.byId.m.scriptResult;

  beforeEach(() => stEcho.mockClear());

  test('stores the pipe, seeds variables, saves, re-renders', async () => {
    const env = makeEnv(async () => ({ pipe: 'user/images/n.png' }));
    await env.run();
    expect(stored(env.message)).toBe('user/images/n.png');
    expect(env.letVariable).toHaveBeenCalledWith('data.a', '1');
    expect(env.ctx.saveChat).toHaveBeenCalled();
    expect(env.render).toHaveBeenCalled();
  });

  test('an empty pipe deletes the stored result', async () => {
    const env = makeEnv(async () => ({ pipe: '' }));
    await env.run();
    expect(stored(env.message)).toBeUndefined();
  });

  test('errors toast with the module name and keep the old result', async () => {
    for (const result of [{ isError: true, errorMessage: 'boom' }, { isAborted: true }]) {
      const env = makeEnv(async () => result);
      await env.run();
      expect(stored(env.message)).toBe('old.png');
      expect(stEcho).toHaveBeenCalledWith('error', expect.stringContaining('"Mod"'));
    }
    const thrown = makeEnv(async () => { throw new Error('parse'); });
    await thrown.run();
    expect(stored(thrown.message)).toBe('old.png');
  });

  test('a second call while the first is pending is skipped, and the guard is released after', async () => {
    let release!: () => void;
    const env = makeEnv(() => new Promise((resolve) => { release = () => resolve({ pipe: 'p.png' }); }));
    const first = env.run();
    expect(isScriptRunning(0, 'm')).toBe(true);
    await env.run();
    release();
    await first;
    expect(isScriptRunning(0, 'm')).toBe(false);
    expect(stored(env.message)).toBe('p.png');
  });

  test('a chat switch mid-run drops the result', async () => {
    const env = makeEnv(async () => { env.ctx.chatId = 'c2'; return { pipe: 'n.png' }; });
    await env.run();
    expect(stored(env.message)).toBe('old.png');
  });

  test('a missing parser shows one clear error', async () => {
    const env = makeEnv(async () => ({ pipe: 'x' }));
    env.ctx.SlashCommandParser = undefined;
    await env.run();
    expect(stEcho).toHaveBeenCalledTimes(1);
    expect(stEcho).toHaveBeenCalledWith('error', expect.stringContaining('SlashCommandParser'));
  });

  test('open <details> survive the run: state is captured before the first re-render', async () => {
    document.body.innerHTML = '<div class="mes" mesid="0"><div class="mes_ztracker"><details open></details></div></div>';
    const env = makeEnv(async () => ({ pipe: 'p.png' }));
    env.render.mockImplementation(() => {
      document.querySelector('.mes_ztracker')!.innerHTML = '<details></details>'; // a real re-render resets the state
    });
    await env.run();
    expect((document.querySelector('details') as HTMLDetailsElement).open).toBe(true);
  });

  test('corrupt settings never reject, they toast', async () => {
    const env = makeEnv(async () => ({ pipe: 'x' }));
    env.settingsManager.getSettings = () => ({ modules: [{ id: 'm', name: 'Mod', postGenerationScript: { script: 5, enabled: true } }] });
    await expect(env.run()).resolves.toBeUndefined();
    expect(stEcho).toHaveBeenCalledWith('error', expect.stringContaining('"Mod"'));
  });

  test('disabled or empty scripts do nothing', async () => {
    const env = makeEnv(async () => ({ pipe: 'x' }), '   ');
    await env.run();
    expect(env.render).not.toHaveBeenCalled();
  });
});
