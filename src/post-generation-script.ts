/**
 * Per-Module after-generation STscript: builds the scope variables handed to the script, runs it through
 * SillyTavern's SlashCommandParser, and stores the final pipe as `scriptResult` on the Module's tracker record.
 * Tracker values are only ever seeded as scope variables, never pasted into the script text.
 */
import type { ExtensionSettingsManager } from 'sillytavern-utils-lib';
import type { ExtensionSettings } from './config.js';
import { CHAT_MESSAGE_SCHEMA_VALUE_KEY, SCRIPT_RESULT_KEY, getTrackerModuleRecord } from './tracker.js';
import { captureDetailsState, restoreDetailsState } from './ui/tracker-action-helpers.js';

/**
 * Stand-in for SillyTavern's SlashCommandAbortController (not exposed on getContext()). Same shape: `/abort`
 * calls `abort()`, `/sd` listens for the 'abort' event, and the closure reads `signal.aborted/paused/isQuiet`.
 */
class ScriptAbortController extends EventTarget {
  signal = { aborted: false, paused: false, isQuiet: false, reason: null as string | null };
  abort(reason = 'No reason.', isQuiet = false) {
    Object.assign(this.signal, { aborted: true, isQuiet, reason });
    this.dispatchEvent(new Event('abort'));
  }
  pause(reason = 'No reason.') {
    Object.assign(this.signal, { paused: true, reason });
    this.dispatchEvent(new Event('pause'));
  }
  continue(reason = 'No reason.') {
    Object.assign(this.signal, { paused: false, reason });
    this.dispatchEvent(new Event('continue'));
  }
}

/** Who started a run: a full generation, the Run script icon, or the one follow-up after a generation that landed mid-run. */
export type ScriptRunTrigger = 'generation' | 'manual' | 'follow-up';

type ActiveRun = {
  controller: ScriptAbortController;
  trigger: ScriptRunTrigger;
  followUpQueued: boolean;
  chatId: unknown;
  message: unknown;
};
const activeRuns = new Map<string, ActiveRun>();
const runKey = (chatId: unknown, messageId: number, moduleId: string) => `${chatId}:${messageId}:${moduleId}`;

/** True while a script run holds the guard for this message and Module (drives the spinning Run script icon). */
export function isScriptRunning(messageId: number, moduleId: string): boolean {
  const chatId = getContext()?.chatId;
  return activeRuns.has(runKey(chatId, messageId, moduleId));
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
  /** Default 'manual'. See the run rules on runPostGenerationScript. */
  trigger?: ScriptRunTrigger;
}

/**
 * Runs the Module's enabled script for a message. Never rejects: failures become an error toast and leave the record unchanged.
 * While a run for the same chat/message/Module is active: a manual call cancels it quietly; a generation call queues one
 * follow-up run on the new data (the running result is then dropped as stale). A follow-up never queues another, so a
 * script that regenerates its own Module cannot loop.
 */
export async function runPostGenerationScript(options: RunPostGenerationScriptOptions): Promise<void> {
  const { messageId, moduleId, settingsManager, render, notifyError, trigger = 'manual' } = options;
  let key: string | undefined;
  let run: ActiveRun | undefined;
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
    if (!trackerData) return;
    const active = activeRuns.get(runKey(chatId, messageId, moduleId));
    if (active) {
      if (trigger === 'manual') {
        active.followUpQueued = false; // a cancel stops everything pending for this tracker
        active.controller.abort('Cancelled by user.', true);
      } else if (active.trigger !== 'follow-up') active.followUpQueued = true;
      return;
    }
    key = runKey(chatId, messageId, moduleId);
    run = { controller: new ScriptAbortController(), trigger, followUpQueued: false, chatId, message };
    activeRuns.set(key, run);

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
    // Without a controller, `/abort` throws on null and `/sd` cannot be stopped (SillyTavern always passes one).
    const closure = new ctx.SlashCommandParser().parse(config.script, true, null, run.controller);
    for (const [name, value] of Object.entries(buildScriptVariables(messageId, module, trackerData))) {
      closure.scope.letVariable(name, value);
    }
    const result = await closure.execute();
    if (result?.isAborted) {
      if (result.isQuietlyAborted) return; // `/abort` (quiet by default) or a cancel click: not an error
      throw new Error(result.abortReason || 'the script was aborted.');
    }
    if (result?.isError) throw new Error(result.errorMessage || 'the script failed.');
    if (run.followUpQueued) return; // the tracker was regenerated mid-run: this result is stale, the follow-up replaces it

    const current = getContext();
    const record = current?.chatId === chatId ? getTrackerModuleRecord(current.chat?.[messageId], moduleId) : undefined;
    if (!record || current.chat[messageId] !== message) return; // chat or message changed mid-run
    const text = String(result?.pipe ?? '');
    if (text) record[SCRIPT_RESULT_KEY] = text;
    else delete record[SCRIPT_RESULT_KEY];
    await ctx.saveChat();
  } catch (error) {
    notifyError(`After-generation script of "${moduleName}" failed: ${describeError(error)}`);
  } finally {
    if (key) {
      activeRuns.delete(key);
      try {
        rerender(); // show the result or clear the spinner
      } catch (error) {
        console.error('zTracker: re-render after script run failed', error);
      }
    }
    // In finally so the early returns above (stale result) still reach it; skipped when the chat or message changed
    // (messageId would point at another chat's message). The follow-up itself never rejects.
    const now = getContext();
    if (run?.followUpQueued && now?.chatId === run.chatId && now.chat?.[messageId] === run.message) {
      await runPostGenerationScript({ ...options, trigger: 'follow-up' });
    }
  }
}

/** Message plus the line/column SillyTavern's parser and execution errors carry. */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { line, column } = error as Error & { line?: unknown; column?: unknown };
  return typeof line === 'number' ? `${error.message} (line ${line}, column ${column})` : error.message;
}

function getContext() {
  return (globalThis as any).SillyTavern?.getContext?.();
}
