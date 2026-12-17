/**
 * @jest-environment node
 */

/**
 * Guards the temporary patches/sillytavern-utils-lib+1.0.64.patch: zTracker passes the library system
 * prompt to buildPrompt as `systemPromptContent`, an option the stock 1.0.64 bundle silently ignores.
 * The real buildPrompt imports host files by relative path and cannot be loaded in Jest, so this
 * checks the installed bundle text; behaviour is covered by the live smoke test.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BuildPromptOptions } from 'sillytavern-utils-lib';

describe('sillytavern-utils-lib systemPromptContent patch', () => {
  test('the installed prompt-builder bundle carries the option (patch-package applied)', () => {
    const bundle = readFileSync(join(process.cwd(), 'node_modules', 'sillytavern-utils-lib', 'dist', 'prompt-builder.js'), 'utf8');

    expect(bundle).toContain('systemPromptContent');
  });

  test('the option is accepted by the BuildPromptOptions type', () => {
    const options: BuildPromptOptions = { systemPromptContent: 'text' };

    expect(options.systemPromptContent).toBe('text');
  });
});
