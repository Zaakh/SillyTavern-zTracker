/**
 * @jest-environment jsdom
 */

import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PostGenerationScriptSection } from '../components/settings/PostGenerationScriptSection.js';

describe('PostGenerationScriptSection hints', () => {
  let root: Root;
  let mod: any;
  const render = () =>
    act(() => {
      root.render(<PostGenerationScriptSection selectedModule={mod} updateModule={(fn) => { fn(mod); render(); }} />);
    });
  const hints = () => ({
    badge: !!document.querySelector('summary .ztracker-module-badge'),
    note: !!document.querySelector('.notes'),
  });

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '<div id="root"></div>';
    root = createRoot(document.getElementById('root')!);
  });
  afterEach(() => act(() => root.unmount()));

  it('shows both hints for text with the toggle off, and updates live when toggled', () => {
    mod = { postGenerationScript: { script: '/sd x', enabled: false } };
    render();
    expect(hints()).toEqual({ badge: true, note: true });
    expect(document.querySelector('summary')!.textContent).toBe('After-generation script Defined, not active');

    act(() => (document.querySelector('input[type=checkbox]') as HTMLInputElement).click());
    expect(hints()).toEqual({ badge: false, note: false });
  });

  it('shows no hint for empty, whitespace-only or enabled scripts', () => {
    for (const pg of [{ script: '', enabled: false }, { script: '  \n ', enabled: false }, { script: '/sd x', enabled: true }]) {
      mod = { postGenerationScript: pg };
      render();
      expect(hints()).toEqual({ badge: false, note: false });
    }
  });

  it('renders without a script field and uses an Example placeholder', () => {
    mod = { postGenerationScript: { enabled: false } };
    expect(() => render()).not.toThrow();
    expect(hints()).toEqual({ badge: false, note: false });
    expect(document.querySelector('textarea')!.placeholder).toMatch(/^Example:/);
  });
});
