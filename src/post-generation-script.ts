/**
 * Per-Module after-generation STscript: builds the scope variables handed to the script, runs it through
 * SillyTavern's SlashCommandParser, and stores the final pipe as `scriptResult` on the Module's tracker record.
 * Tracker values are only ever seeded as scope variables, never pasted into the script text.
 */
import type { ExtensionSettingsManager } from 'sillytavern-utils-lib';
import type { ExtensionSettings } from './config.js';
import { CHAT_MESSAGE_SCHEMA_VALUE_KEY, SCRIPT_RESULT_KEY, getTrackerModuleRecord } from './tracker.js';
import { captureDetailsState, restoreDetailsState } from './ui/tracker-action-helpers.js';

const runningKeys = new Set<string>();
const runKey = (chatId: unknown, messageId: number, moduleId: string) => `${chatId}:${messageId}:${moduleId}`;

/** True while a script run holds the guard for this message and Module (drives the spinning Run script icon). */
export function isScriptRunning(messageId: number, moduleId: string): boolean {
  const chatId = getContext()?.chatId;
  return runningKeys.has(runKey(chatId, messageId, moduleId));
}

/** Seeds-ready variables: ids, whole tracker as JSON, and each leaf as `data.<dotted.path>` (arrays also as JSON text). All values are strings. */
export function buildScriptVariables(
  messageId: number,
  module: { id: string; name: string },
  trackerData: unknown,
): Record<string, string> {
  const vars: Record<string, string> = {
    ztracker_message_id: String(messageId),
    ztracker_module_id: module.id,
    ztracker_module_name: module.name,
    ztracker_data: JSON.stringify(trackerData ?? {}),
  };
  const walk = (value: unknown, path: string) => {
    if (value !== null && typeof value === 'object') {
      if (Array.isArray(value)) vars[path] = JSON.stringify(value);
      for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
    } else {
      vars[path] = value === null || value === undefined ? '' : String(value);
    }
  };
  if (trackerData !== null && typeof trackerData === 'object') {
    for (const [key, child] of Object.entries(trackerData)) walk(child, `data.${key}`);
  }
  return vars;
}

export interface RunPostGenerationScriptOptions {
  messageId: number;
  moduleId: string;
  settingsManager: ExtensionSettingsManager<ExtensionSettings>;
  /** Re-renders the Module's block on the message. */
  render: (messageId: number, moduleId: string) => void;
  /** Shows an error toast (injected so this module stays import-safe for tests and for tracker.ts). */
  notifyError: (message: string) => void;
}

/** Runs the Module's enabled script for a message. Never rejects: failures become an error toast and leave the record unchanged. */
export async function runPostGenerationScript(options: RunPostGenerationScriptOptions): Promise<void> {
  const { messageId, moduleId, settingsManager, render, notifyError } = options;
  let key: string | undefined;
  let moduleName = moduleId;
  let rerender = () => render(messageId, moduleId);
  try {
    const module = settingsManager.getSettings().modules?.find((m) => m.id === moduleId);
    if (module) moduleName = module.name;
    const config = module?.postGenerationScript;
    if (!module || !config?.enabled || !config.script.trim()) return;

    const ctx = getContext();
    const chatId = ctx.chatId;
    const message = ctx.chat?.[messageId];
    const trackerData = getTrackerModuleRecord(message, moduleId)?.[CHAT_MESSAGE_SCHEMA_VALUE_KEY];
    key = runKey(chatId, messageId, moduleId);
    if (!trackerData || runningKeys.has(key)) {
      key = undefined; // not ours to release
      return;
    }
    runningKeys.add(key);

    // Every re-render below would collapse open <details>, so capture once and restore after each.
    const detailsState = captureDetailsState(messageId);
    rerender = () => {
      render(messageId, moduleId);
      restoreDetailsState(messageId, detailsState);
    };
    try {
      rerender(); // show the spinning icon
    } catch (error) {
      console.error('zTracker: could not show script progress', error);
    }

    if (typeof ctx.SlashCommandParser !== 'function') {
      throw new Error('this SillyTavern version does not expose SlashCommandParser.');
    }
    const closure = new ctx.SlashCommandParser().parse(config.script, true);
    for (const [name, value] of Object.entries(buildScriptVariables(messageId, module, trackerData))) {
      closure.scope.letVariable(name, value);
    }
    const result = await closure.execute();
    if (result?.isError || result?.isAborted) {
      throw new Error(result.errorMessage || 'the script was aborted.');
    }

    const current = getContext();
    const record = current?.chatId === chatId ? getTrackerModuleRecord(current.chat?.[messageId], moduleId) : undefined;
    if (!record || current.chat[messageId] !== message) return; // chat or message changed mid-run
    const text = String(result?.pipe ?? '');
    if (text) record[SCRIPT_RESULT_KEY] = text;
    else delete record[SCRIPT_RESULT_KEY];
    await ctx.saveChat();
    runningKeys.delete(key);
    key = undefined;
    rerender();
  } catch (error) {
    notifyError(`After-generation script of "${moduleName}" failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (key) {
      runningKeys.delete(key);
      try {
        rerender(); // failure/early-exit path: clear the spinner
      } catch (error) {
        console.error('zTracker: re-render after script run failed', error);
      }
    }
  }
}

function getContext() {
  return (globalThis as any).SillyTavern?.getContext?.();
}
