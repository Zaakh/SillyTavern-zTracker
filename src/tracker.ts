import Handlebars from 'handlebars';
import type { Message } from 'sillytavern-utils-lib';
import type { ChatMessage } from 'sillytavern-utils-lib/types';
import { DEFAULT_EMBED_SNAPSHOT_HEADER, getOrderedTrackerModules } from './config.js';
import type { ExtensionSettings, TrackerModuleSettings } from './config.js';
import { CHAT_METADATA_SCHEMA_PRESET_KEY, DEFAULT_MODULE_ID, EXTENSION_KEY } from './extension-metadata.js';
import {
  buildSnapshotHeaderPrefix,
  buildStandaloneSnapshotContent,
  formatEmbeddedTrackerSnapshot,
} from './embed-snapshot-transform.js';
import { getLorebookLink } from './lorebook-export.js';
import { appliedCount } from './world-info-policy.js';
import type { TrackerWorldInfoOutcome, TrackerWorldInfoReport } from './world-info-policy.js';
import { toShortTrackerLabel } from './tracker-helpers.js';
import {
  buildArrayItemCleanupTarget,
  buildArrayItemFieldCleanupTarget,
  findTrackerCleanupTarget,
  hasTrackerCleanupTarget,
  sanitizeArrayItemFieldKeys,
} from './tracker-parts.js';

export { CHAT_METADATA_SCHEMA_PRESET_KEY };
export const CHAT_MESSAGE_SCHEMA_PRESET_KEY = 'schemaKey';
export const CHAT_MESSAGE_SCHEMA_VALUE_KEY = 'value';
/** Final pipe of a Module's after-generation script (see post-generation-script.ts). */
export const SCRIPT_RESULT_KEY = 'scriptResult';

/** Returns the value only if it is a relative path or a same-origin http(s) URL; anything else becomes ''. */
export function toSafeScriptResultUrl(value: string): string {
  const text = (value ?? '').trim();
  if (!text || text.startsWith('//') || text.startsWith('\\')) return '';
  try {
    const base = globalThis.location?.href ?? 'http://localhost/';
    const url = new URL(text, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.origin === new URL(base).origin ? text : '';
  } catch {
    return '';
  }
}
export const CHAT_MESSAGE_SCHEMA_HTML_KEY = 'html';
export const CHAT_MESSAGE_PARTS_ORDER_KEY = 'partsOrder';
export const CHAT_MESSAGE_PARTS_META_KEY = 'partsMeta';
export const CHAT_MESSAGE_PENDING_REDACTIONS_KEY = 'pendingRedactions';
export const CHAT_MESSAGE_MODULES_KEY = 'byId';

const TRACKER_RECORD_KEYS = [
  CHAT_MESSAGE_SCHEMA_PRESET_KEY,
  CHAT_MESSAGE_SCHEMA_VALUE_KEY,
  CHAT_MESSAGE_SCHEMA_HTML_KEY,
  CHAT_MESSAGE_PARTS_ORDER_KEY,
  CHAT_MESSAGE_PARTS_META_KEY,
  CHAT_MESSAGE_PENDING_REDACTIONS_KEY,
];

function isRecord(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function copyOwnSymbolProperties(source: object, target: object): void {
  for (const symbol of Object.getOwnPropertySymbols(source)) {
    const descriptor = Object.getOwnPropertyDescriptor(source, symbol);
    if (descriptor) {
      Object.defineProperty(target, symbol, descriptor);
    }
  }
}

// structuredClone drops Symbol-keyed properties, which host extensions use as per-generation marks
// (e.g. extra[context.symbols.ignore] from Summarize). Restore them on the cloned message.
// shortcut: only message, extra and source.extra are covered, copy deeper levels if a host marks them.
function restoreSymbolProperties(original: unknown, clone: unknown): void {
  if (!isRecord(original) || !isRecord(clone)) {
    return;
  }

  copyOwnSymbolProperties(original, clone);

  if (isRecord(original.extra) && isRecord(clone.extra)) {
    copyOwnSymbolProperties(original.extra, clone.extra);
  }

  const originalSourceExtra = isRecord(original.source) ? original.source.extra : undefined;
  const cloneSourceExtra = isRecord(clone.source) ? clone.source.extra : undefined;
  if (isRecord(originalSourceExtra) && isRecord(cloneSourceExtra)) {
    copyOwnSymbolProperties(originalSourceExtra, cloneSourceExtra);
  }
}

function hasOwnRecordKey(record: Record<string, any>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function hasLegacyTrackerRecord(extensionData: Record<string, any>): boolean {
  return TRACKER_RECORD_KEYS.some((key) => hasOwnRecordKey(extensionData, key));
}

function mirrorDefaultModuleRecord(extensionData: Record<string, any>, moduleRecord: Record<string, any>): void {
  for (const key of TRACKER_RECORD_KEYS) {
    if (hasOwnRecordKey(moduleRecord, key)) {
      extensionData[key] = moduleRecord[key];
    } else {
      delete extensionData[key];
    }
  }
}

function migrateLegacyTrackerExtensionData(extensionData: Record<string, any>): boolean {
  if (isRecord(extensionData[CHAT_MESSAGE_MODULES_KEY]) || !hasLegacyTrackerRecord(extensionData)) {
    return false;
  }

  extensionData[CHAT_MESSAGE_MODULES_KEY] = {
    [DEFAULT_MODULE_ID]: Object.fromEntries(
      TRACKER_RECORD_KEYS
        .filter((key) => hasOwnRecordKey(extensionData, key))
        .map((key) => [key, extensionData[key]]),
    ),
  };
  return true;
}

export function getTrackerModuleRecordFromExtra(
  extra: Record<string, any> | undefined,
  moduleId = DEFAULT_MODULE_ID,
  createIfMissing = false,
): Record<string, any> | undefined {
  if (!extra) {
    return undefined;
  }

  if (!isRecord(extra[EXTENSION_KEY])) {
    if (!createIfMissing) {
      return undefined;
    }
    extra[EXTENSION_KEY] = {};
  }

  const extensionData = extra[EXTENSION_KEY] as Record<string, any>;
  migrateLegacyTrackerExtensionData(extensionData);

  if (!isRecord(extensionData[CHAT_MESSAGE_MODULES_KEY])) {
    if (!createIfMissing) {
      return undefined;
    }
    extensionData[CHAT_MESSAGE_MODULES_KEY] = {};
  }

  const modules = extensionData[CHAT_MESSAGE_MODULES_KEY] as Record<string, any>;
  if (!isRecord(modules[moduleId])) {
    if (!createIfMissing) {
      return undefined;
    }
    modules[moduleId] = {};
  }

  return modules[moduleId] as Record<string, any>;
}

export function getTrackerModuleRecord(
  message: { extra?: Record<string, any> } | undefined,
  moduleId = DEFAULT_MODULE_ID,
  createIfMissing = false,
): Record<string, any> | undefined {
  if (!message) {
    return undefined;
  }
  if (!message.extra && createIfMissing) {
    message.extra = {};
  }
  return getTrackerModuleRecordFromExtra(message.extra, moduleId, createIfMissing);
}

const WORLD_INFO_OUTCOME_HINT: Record<TrackerWorldInfoOutcome, string> = {
  applied: 'World Info used',
  'none-matched': 'No World Info matched',
  excluded: 'World Info excluded for this tracker',
  'scan-unavailable': 'World Info scan unavailable',
};

/** Extra class, attributes and tooltip for the "World Info used" button: applied-count badge, inactive look, accessible name. */
function worldInfoButtonAttrs(report: TrackerWorldInfoReport | undefined): { className: string; attrs: string } {
  const { count, lowerBound } = appliedCount(report);
  const hint = !report
    ? 'World Info used: not recorded'
    : count > 0
      ? `${count}${lowerBound ? ' or more' : ''} World Info ${count === 1 && !lowerBound ? 'entry was' : 'entries were'} used`
      : (WORLD_INFO_OUTCOME_HINT[report.outcome] ?? WORLD_INFO_OUTCOME_HINT['scan-unavailable']);
  const badge = count > 0 ? ` data-ztracker-count="${count}${lowerBound ? '+' : ''}"` : '';
  return { className: count > 0 ? '' : ' is-empty', attrs: ` role="button" tabindex="0" title="${hint}" aria-label="${hint}"${badge}` };
}

function escapeHtmlAttr(value: string): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function deriveArrayItemFieldsFallback(items: unknown[], idKey: string): string[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  const fields = new Set<string>();
  const sampleCount = Math.min(items.length, 5);
  for (let i = 0; i < sampleCount; i++) {
    const it: any = items[i];
    if (!it || typeof it !== 'object' || Array.isArray(it)) continue;
    for (const key of Object.keys(it)) {
      if (!key) continue;
      fields.add(key);
    }
  }

  return sanitizeArrayItemFieldKeys(Array.from(fields), idKey).sort((a, b) => a.localeCompare(b));
}

function getPendingRedactionTargets(extra: Record<string, any> | undefined): Array<Record<string, any>> {
  const targets = extra?.[CHAT_MESSAGE_PENDING_REDACTIONS_KEY]?.targets;
  return Array.isArray(targets) ? targets : [];
}

function isBlankPendingLabelValue(value: unknown): boolean {
  return value === null || value === '';
}

export interface TrackerContext {
  chat: Array<ChatMessage & { extra?: Record<string, any> }>;
}

export interface RenderTrackerOptions {
  context: TrackerContext;
  document?: Document;
  handlebars?: typeof Handlebars;
  settings?: ExtensionSettings;
  moduleId?: string;
  /** True while an after-generation script run holds this message/Module (spins the Run script icon). */
  isScriptRunning?: (messageId: number, moduleId: string) => boolean;
}

export function findRenderedModuleBlock(messageBlock: Element | null | undefined, moduleId: string): Element | undefined {
  return Array.from(messageBlock?.querySelectorAll('.mes_ztracker') ?? [])
    .find((element) => (element as HTMLElement).dataset.ztrackerModule === moduleId);
}

function getRenderableTrackerModules(
  message: { extra?: Record<string, any> } | undefined,
  settings?: ExtensionSettings,
): Array<{ id: string; name: string; record: Record<string, any> }> {
  const extensionData = message?.extra?.[EXTENSION_KEY];
  if (!isRecord(extensionData)) {
    return [];
  }

  migrateLegacyTrackerExtensionData(extensionData);
  const records = extensionData[CHAT_MESSAGE_MODULES_KEY];
  if (!isRecord(records)) {
    return [];
  }

  const allModules = settings ? getOrderedTrackerModules(settings, { includeDisabled: true }) : [];
  const configuredModules = allModules.filter((module) => module.enabled);
  // Off Modules keep their saved blocks, so their names must resolve too.
  const configuredNames = new Map(allModules.map((module) => [module.id, module.name]));
  const orderedIds = configuredModules.length > 0
    ? configuredModules.map((module) => module.id)
    : Object.keys(records).sort((left, right) => {
        if (left === DEFAULT_MODULE_ID) return -1;
        if (right === DEFAULT_MODULE_ID) return 1;
        return left.localeCompare(right);
      });
  const ids = [...orderedIds, ...Object.keys(records).filter((id) => !orderedIds.includes(id))];

  return ids
    .map((id) => ({ id, name: configuredNames.get(id) ?? id, record: records[id] }))
    .filter((module): module is { id: string; name: string; record: Record<string, any> } => isRecord(module.record));
}

export function renderTracker(messageId: number, options: RenderTrackerOptions): void {
  const { context } = options;
  const doc = options.document ?? globalThis.document;
  const hb = options.handlebars ?? Handlebars;

  if (!context) {
    throw new Error('renderTracker: context is required');
  }
  if (!doc) {
    throw new Error('renderTracker: document is required');
  }
  if (!hb) {
    throw new Error('renderTracker: Handlebars reference is required');
  }

  const message = context.chat?.[messageId];
  const messageBlock = doc.querySelector(`.mes[mesid="${messageId}"]`);
  if (options.moduleId) {
    const existingBlock = messageBlock ? findRenderedModuleBlock(messageBlock, options.moduleId) : undefined;
    existingBlock?.remove();
  } else {
    messageBlock?.querySelectorAll('.mes_ztracker').forEach((element) => element.remove());
  }

  if (!messageBlock) {
    return;
  }

  const allModuleEntries = getRenderableTrackerModules(message, options.settings);
  const moduleEntries = options.moduleId
    ? allModuleEntries.filter((moduleEntry) => moduleEntry.id === options.moduleId)
    : allModuleEntries;
  if (moduleEntries.length === 0) {
    return;
  }

  for (const moduleEntry of moduleEntries) {
    try {
  const extra = moduleEntry.record;

  const trackerData = extra?.[CHAT_MESSAGE_SCHEMA_VALUE_KEY];
  const trackerHtmlSchema = extra?.[CHAT_MESSAGE_SCHEMA_HTML_KEY];
  if (!trackerData || !trackerHtmlSchema) {
    continue;
  }

  // Escape tracker values by default so LLM output and manual edits do not become live DOM.
  const template = hb.compile(trackerHtmlSchema, { strict: true });
  const renderedHtml = template({ data: trackerData, scriptResult: toSafeScriptResultUrl(String(extra?.[SCRIPT_RESULT_KEY] ?? '')) });
  const container = doc.createElement('div');
  container.className = 'mes_ztracker';
  container.dataset.ztrackerModule = moduleEntry.id;
  container.innerHTML = renderedHtml;

  const partsOrder: string[] =
    (extra?.[CHAT_MESSAGE_PARTS_ORDER_KEY] as any) ?? Object.keys(trackerData ?? {});
  const partsMeta: Record<string, any> = (extra?.[CHAT_MESSAGE_PARTS_META_KEY] as any) ?? {};
  const pendingTargets = getPendingRedactionTargets(extra);
  const partsButtons = partsOrder
    .map((k) => {
      const safeKey = escapeHtmlAttr(k);
      const value = (trackerData as any)?.[k];
      const partTarget = { kind: 'part' as const, partKey: k };
      const isPartPending = hasTrackerCleanupTarget(pendingTargets as any, partTarget as any);
      const partPendingClass = isPartPending ? ' is-pending-redaction' : '';
      const partPendingText = isPartPending ? ' (pending recreation)' : '';
      const arrayItems = Array.isArray(value)
        ? `<div class="ztracker-part-items" title="Regenerate individual items">${value
            .map((item: any, index: number) => {
              const idKey =
                typeof partsMeta?.[k]?.idKey === 'string' && partsMeta[k].idKey.trim() ? partsMeta[k].idKey.trim() : 'name';
              const idValue = item && typeof item === 'object' && typeof item[idKey] === 'string' ? item[idKey] : '';
              const itemTarget = buildArrayItemCleanupTarget(k, index, idKey && idValue ? { idKey, idValue } : undefined);
              const pendingItemTarget = findTrackerCleanupTarget(pendingTargets as any, itemTarget as any);
              const pendingItemLabel =
                pendingItemTarget?.kind === 'array-item' && typeof pendingItemTarget.displayLabel === 'string'
                  ? pendingItemTarget.displayLabel
                  : undefined;
              const label = escapeHtmlAttr(
                pendingItemLabel && isBlankPendingLabelValue(item)
                  ? pendingItemLabel
                  : toShortTrackerLabel(item),
              );
              const itemName = item && typeof item === 'object' && typeof item.name === 'string' ? item.name : '';
              const safeName = itemName ? ` data-ztracker-name="${escapeHtmlAttr(itemName)}"` : '';
              const safeId =
                idKey && idValue
                  ? ` data-ztracker-idkey="${escapeHtmlAttr(idKey)}" data-ztracker-idvalue="${escapeHtmlAttr(idValue)}"`
                  : '';
              const itemPendingClass = pendingItemTarget ? ' is-pending-redaction' : '';
              const title = itemName
                ? `Regenerate ${safeKey} (${escapeHtmlAttr(itemName)})`
                : `Regenerate ${safeKey}[${index}]`;
              const itemTitle = `${title}${pendingItemTarget ? ' (pending recreation)' : ''}`;

              const fieldsFromMeta: string[] = Array.isArray(partsMeta?.[k]?.fields) ? partsMeta[k].fields : [];
              const sanitizedFieldsFromMeta = sanitizeArrayItemFieldKeys(fieldsFromMeta, idKey);
              const fields: string[] =
                sanitizedFieldsFromMeta.length > 0
                  ? sanitizedFieldsFromMeta
                  : item && typeof item === 'object' && !Array.isArray(item)
                    ? deriveArrayItemFieldsFallback(value, idKey)
                    : [];
              const fieldButtons = fields
                .map((fieldKey: string) => {
                  const safeField = escapeHtmlAttr(fieldKey);
                  const fieldTarget = buildArrayItemFieldCleanupTarget(
                    k,
                    index,
                    fieldKey,
                    idKey && idValue ? { idKey, idValue } : undefined,
                  );
                  const isFieldPending = hasTrackerCleanupTarget(pendingTargets as any, fieldTarget as any);
                  const fieldPendingClass = isFieldPending ? ' is-pending-redaction' : '';
                  const fieldTitle = itemName
                    ? `Regenerate ${safeKey} (${escapeHtmlAttr(itemName)}).${safeField}`
                    : `Regenerate ${safeKey}[${index}].${safeField}`;
                  return `<div class="ztracker-array-item-field-regenerate-button${fieldPendingClass}" data-ztracker-part="${safeKey}" data-ztracker-index="${index}" data-ztracker-field="${safeField}"${safeName}${safeId} title="${fieldTitle}${isFieldPending ? ' (pending recreation)' : ''}">${safeField}</div>`;
                })
                .join('');

              const fieldsBlock = fieldButtons ? `<div class="ztracker-array-item-fields">${fieldButtons}</div>` : '';

              return `<div class="ztracker-array-item-row">
                <div class="ztracker-array-item-regenerate-button${itemPendingClass}" data-ztracker-part="${safeKey}" data-ztracker-index="${index}"${safeName}${safeId} title="${itemTitle}">${label}</div>
                ${fieldsBlock}
              </div>`;
            })
            .join('')}</div>`
        : '';

      return `<div class="ztracker-part-row">
        <div class="ztracker-part-regenerate-button${partPendingClass}" data-ztracker-part="${safeKey}" title="Regenerate ${safeKey}${partPendingText}">${safeKey}</div>
        ${arrayItems}
      </div>`;
    })
    .join('');

  // The body-level lorebook menu would point at a stale icon after a re-render, so drop it.
  doc.querySelectorAll('.ztracker-lorebook-menu').forEach((menu) => menu.remove());

  const controls = doc.createElement('div');
  controls.className = 'ztracker-controls';
  // The lorebook menu reads the link target from these when it opens, so Replace can name it.
  const link = getLorebookLink(extra);
  const lorebookLinkAttrs = link
    ? ` data-ztracker-lorebook-book="${escapeHtmlAttr(link.book)}" data-ztracker-lorebook-title="${escapeHtmlAttr(link.title)}"`
    : '';
  const regenerateHint =
    'Regenerate this tracker from scratch using the schema preset selected for this chat and its template. Existing data is replaced, not migrated.';
  const wiButton = worldInfoButtonAttrs(extra?.worldInfo);
  const scriptConfig = options.settings?.modules.find((m) => m.id === moduleEntry.id)?.postGenerationScript;
  const scriptRunning = options.isScriptRunning?.(messageId, moduleEntry.id);
  const runScriptButton = scriptConfig?.enabled && scriptConfig.script.trim()
    ? `<div class="ztracker-run-script-button fa-solid fa-play${scriptRunning ? ' spinning' : ''}" title="${scriptRunning ? 'Script running: click to cancel' : 'Run after-generation script'}" role="button" tabindex="0"></div>`
    : '';
  controls.innerHTML = `
    <div class="ztracker-regenerate-button fa-solid fa-arrows-rotate" title="${regenerateHint}" aria-label="${regenerateHint}"></div>
    <details class="ztracker-parts-details" title="Regenerate individual parts">
      <summary class="ztracker-parts-summary fa-solid fa-list"></summary>
      <div class="ztracker-parts-list">${partsButtons}</div>
    </details>
    <div class="ztracker-cleanup-button fa-solid fa-eraser" title="Clear or recreate selected tracker targets"></div>
    <div class="ztracker-world-info-button fa-solid fa-book-atlas${wiButton.className}"${wiButton.attrs}></div>
    <div class="ztracker-lorebook-button fa-solid fa-book" title="Lorebook actions"${lorebookLinkAttrs}></div>
    ${runScriptButton}
    <div class="ztracker-edit-button fa-solid fa-code" title="Edit Tracker Data"></div>
    <div class="ztracker-delete-button fa-solid fa-trash-can" title="Delete Tracker"></div>
  `;

  if (pendingTargets.length > 0) {
    const pendingStatus = doc.createElement('div');
    pendingStatus.className = 'ztracker-pending-redactions-status';
    pendingStatus.textContent = `${pendingTargets.length} tracker ${pendingTargets.length === 1 ? 'target' : 'targets'} cleared`;
    container.prepend(pendingStatus);
  }

  const label = doc.createElement('div');
  label.className = 'ztracker-module-label';
  label.textContent = moduleEntry.name;
  container.prepend(label);

  container.prepend(controls);

  const moduleIndex = allModuleEntries.findIndex((entry) => entry.id === moduleEntry.id);
  const followingBlock = allModuleEntries
    .slice(moduleIndex + 1)
    .map((entry) => findRenderedModuleBlock(messageBlock, entry.id))
    .find((element): element is Element => !!element);
  (followingBlock ?? messageBlock.querySelector('.mes_text'))?.before(container);
    } catch (error) {
      console.error(`Error rendering zTracker module ${moduleEntry.id} on message ${messageId}, keeping other modules:`, error);
    }
  }
}

// Keeps the embedded tracker speaker label aligned with the existing configurable header.
// Exported for reuse by chained-history assembly (`tracker-module-chaining.ts`), which formats
// standalone prepended snapshots using the same virtual-character label convention.
export function deriveEmbeddedTrackerSpeakerName(settings: TrackerModuleSettings): string {
  const header = settings.embedZTrackerSnapshotHeader ?? DEFAULT_EMBED_SNAPSHOT_HEADER;
  const trimmedLabel = header.replace(/:+\s*$/, '').trim();
  return trimmedLabel || 'Tracker';
}

const EMBEDDED_TRACKER_SNAPSHOT_MARKER = Symbol('embeddedTrackerSnapshot');

type IncludeZTrackerMessagesOptions = {
  moduleId?: string;
  /**
   * Applies only to `embedRole === 'assistant'`: a Text Completion prompt has to end on a
   * resolvable assistant reply cue, so an ambiguous terminal assistant snapshot gets inlined
   * into the tracked user turn (or raw-fallback anchored) instead of staying standalone. Has
   * no effect on `'user'` or `'system'` embed roles - those always inject as a standalone
   * message regardless of this flag.
   */
  preserveTextCompletionTurnAlternation?: boolean;
  /**
   * When the host confirms a group chat, avoid synthesizing a terminal assistant reply
   * cue from prior speaker history alone.
   */
  isGroupChat?: boolean;
  /**
   * Host-confirmed active assistant label for terminal solo-chat fallbacks.
   * Prefer this over history inference when SillyTavern already knows the reply speaker.
   */
  assistantReplyLabel?: string;
};

// Returns the configured embed role unchanged - no Text Completion downgrade. 'system' and
// 'user' always inject standalone; only 'assistant' gets special-cased downstream in
// includeZTrackerMessages via preserveTextCompletionTurnAlternation.
function resolveEmbeddedTrackerRole(
  settings: TrackerModuleSettings,
): TrackerModuleSettings['embedZTrackerRole'] {
  return settings.embedZTrackerRole ?? 'user';
}

function isUserConversationTurn(message: { role?: string; is_user?: boolean }): boolean {
  return message.role === 'user' || message.is_user === true;
}

function isAssistantConversationTurn(message: { role?: string; is_user?: boolean; is_system?: boolean }): boolean {
  if (message.role === 'assistant') {
    return true;
  }

  if (message.role === 'user' || message.role === 'system' || message.is_system === true) {
    return false;
  }

  return message.is_user === false;
}

function canInlineEmbeddedTracker(
  message: { role?: string; is_user?: boolean; is_system?: boolean },
  embedRole: TrackerModuleSettings['embedZTrackerRole'],
): boolean {
  if (embedRole === 'assistant') {
    return isAssistantConversationTurn(message);
  }

  if (embedRole === 'user') {
    return isUserConversationTurn(message);
  }

  return false;
}

function getMessageText(message: { content?: string; mes?: string }): string {
  if (typeof message.content === 'string' && message.content.trim().length > 0) {
    return message.content;
  }

  if (typeof message.mes === 'string' && message.mes.trim().length > 0) {
    return message.mes;
  }

  return '';
}

function isGenericRoleSpeakerName(value: string): boolean {
  return ['user', 'assistant', 'system'].includes(value.trim().toLowerCase());
}

// Host prompt builders may pass role markers as source.name; those are not display names.
export function normalizePromptSpeakerName(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 && !isGenericRoleSpeakerName(trimmed) ? trimmed : undefined;
}

function getMessageSpeakerName(message: { name?: string; source?: { name?: string } }): string | undefined {
  return normalizePromptSpeakerName(message.name) ?? normalizePromptSpeakerName(message.source?.name);
}

function getSingleAssistantReplyLabel(
  messages: Array<{ role?: string; is_user?: boolean; is_system?: boolean; name?: string; source?: { name?: string } }>,
): string | undefined {
  let assistantLabel: string | undefined;

  for (const message of messages) {
    if (!isAssistantConversationTurn(message)) {
      continue;
    }

    const speakerName = getMessageSpeakerName(message);
    if (!speakerName) {
      continue;
    }

    if (assistantLabel && assistantLabel !== speakerName) {
      return undefined;
    }

    assistantLabel = speakerName;
  }

  return assistantLabel;
}

export function includeZTrackerMessages<T extends Message | ChatMessage>(
  messages: T[],
  settings: TrackerModuleSettings,
  options: IncludeZTrackerMessagesOptions = {},
): T[] {
  const moduleId = options.moduleId ?? DEFAULT_MODULE_ID;
  // SillyTavern sometimes keeps speaker attribution only on source.name.
  // Promote it onto cloned chat turns so instruct-mode prompt assembly can still emit named dialogue.
  const copyMessages = structuredClone(messages).map((message: T, index: number) => {
    const existingName = normalizePromptSpeakerName((message as any).name);
    const sourceName = normalizePromptSpeakerName((message as any).source?.name);
    const speakerName = existingName ?? sourceName;

    let result: T = message;
    if (speakerName) {
      if ((message as any).name !== speakerName) {
        result = { ...message, name: speakerName } as T;
      }
    } else if (typeof (message as any).name === 'string' && isGenericRoleSpeakerName((message as any).name)) {
      const { name: _discardedName, ...messageWithoutRoleName } = message as any;
      result = messageWithoutRoleName as T;
    }

    // Restore onto the returned object: spread/rest above would drop non-enumerable Symbols.
    restoreSymbolProperties(messages[index], result);
    return result;
  });
  const embedRole = resolveEmbeddedTrackerRole(settings);
  const configuredAssistantReplyLabel =
    typeof options.assistantReplyLabel === 'string' && options.assistantReplyLabel.trim().length > 0
      ? options.assistantReplyLabel.trim()
      : undefined;

  if (settings.includeLastXZTrackerMessages > 0) {
    for (let i = 0; i < settings.includeLastXZTrackerMessages; i++) {
      let foundMessage: T | null = null;
      let foundIndex = -1;
      // SillyTavern may pass a chat array that ends on the most recent user message
      // (e.g. Options → Regenerate can produce a 2-message prompt). We must consider
      // the last message as a valid tracker source.
      for (let j = copyMessages.length - 1; j >= 0; j--) {
        const message = copyMessages[j];
        const extra = 'source' in message ? (message as Message).source?.extra : (message as ChatMessage).extra;
        // @ts-ignore - we avoid mutating the original object across include iterations
        const trackerRecord = getTrackerModuleRecordFromExtra(extra, moduleId);
        const foundModules = isRecord((message as any).zTrackerFoundModules)
          ? (message as any).zTrackerFoundModules
          : {};
        if (!foundModules[moduleId] && trackerRecord?.[CHAT_MESSAGE_SCHEMA_VALUE_KEY]) {
          foundModules[moduleId] = true;
          (message as any).zTrackerFoundModules = foundModules;
          foundMessage = message;
          foundIndex = j;
          break;
        }
      }
      if (foundMessage) {
        let insertionIndex = foundIndex;
        const extra =
          'source' in foundMessage
            ? (foundMessage as Message).source?.extra
            : (foundMessage as ChatMessage).extra;
        const trackerValue = getTrackerModuleRecordFromExtra(extra, moduleId)?.[CHAT_MESSAGE_SCHEMA_VALUE_KEY] || {};
        const useCharacterName = settings.embedZTrackerAsCharacter ?? false;
        const header = settings.embedZTrackerSnapshotHeader ?? DEFAULT_EMBED_SNAPSHOT_HEADER;
        const snapshot = formatEmbeddedTrackerSnapshot(trackerValue, settings, {
          moduleName: settings.modules?.find((module) => module.id === moduleId)?.name,
        });
        const { lang, text, wrapInCodeFence } = snapshot;
        const speakerName = useCharacterName ? deriveEmbeddedTrackerSpeakerName(settings) : undefined;
        const prefix = buildSnapshotHeaderPrefix(header, useCharacterName);
        const content = buildStandaloneSnapshotContent(snapshot, header, useCharacterName);
        const trailingMessages = copyMessages.slice(foundIndex + 1);
        // Only a single empty assistant turn is treated as SillyTavern's reply prefill.
        // Real multi-character assistant replies must keep the snapshot anchored after
        // the tracked source turn instead of moving it to the terminal assistant slot.
        const hasTrailingAssistantPrefill =
          embedRole === 'assistant'
          && trailingMessages.length === 1
          && isAssistantConversationTurn(
            trailingMessages[0] as { role?: string; is_user?: boolean; is_system?: boolean },
          )
          && getMessageText(trailingMessages[0] as { content?: string; mes?: string }).length === 0;
        if (hasTrailingAssistantPrefill) {
          insertionIndex = copyMessages.length - 1;
        }
        const isTerminalTrackedUser =
          foundIndex === copyMessages.length - 1
          && isUserConversationTurn(foundMessage as { role?: string; is_user?: boolean });
        let terminalAssistantReplyLabel: string | undefined;
        if (hasTrailingAssistantPrefill) {
          terminalAssistantReplyLabel = getMessageSpeakerName(
            copyMessages[copyMessages.length - 1] as { name?: string; source?: { name?: string } },
          );
        } else if (configuredAssistantReplyLabel && isTerminalTrackedUser) {
          terminalAssistantReplyLabel = configuredAssistantReplyLabel;
        } else if (options.isGroupChat === false && isTerminalTrackedUser) {
          terminalAssistantReplyLabel = getSingleAssistantReplyLabel(
            copyMessages.slice(0, foundIndex) as Array<{
              role?: string;
              is_user?: boolean;
              is_system?: boolean;
              name?: string;
              source?: { name?: string };
            }>,
          );
        }
        // Only inline a terminal assistant snapshot when we cannot safely synthesize
        // the assistant reply cue. Single-speaker chats can still end on a raw
        // assistant snapshot followed by that speaker label.
        const shouldInlineTerminalAssistantSnapshot =
          options.preserveTextCompletionTurnAlternation
          && embedRole === 'assistant'
          && !hasTrailingAssistantPrefill
          && !terminalAssistantReplyLabel
          && isTerminalTrackedUser;
        // When SillyTavern already appended an assistant prefill turn, keep the
        // injected snapshot as raw assistant text so the prompt still ends on the
        // assistant reply cue instead of opening a new user block.
        const needsRawTerminalAssistantSnapshot =
          options.preserveTextCompletionTurnAlternation
          && embedRole === 'assistant'
          && (hasTrailingAssistantPrefill || !!terminalAssistantReplyLabel);

        if (
          options.preserveTextCompletionTurnAlternation
          && (
            canInlineEmbeddedTracker(
              foundMessage as { role?: string; is_user?: boolean; is_system?: boolean },
              embedRole,
            )
            || shouldInlineTerminalAssistantSnapshot
          )
        ) {
          const inlineHeader = useCharacterName ? `${speakerName ?? 'Tracker'}:\n` : prefix;
          const inlineContent = wrapInCodeFence
            ? `${inlineHeader}\`\`\`${lang}\n${text}\n\`\`\``
            : `${inlineHeader}${text}`;
          const existingContent = getMessageText(foundMessage as { content?: string; mes?: string }).trimEnd();
          const mergedContent = existingContent.length > 0
            ? `${existingContent}\n\n${inlineContent}`
            : inlineContent;

          (copyMessages[foundIndex] as any).content = mergedContent;
          if (typeof (copyMessages[foundIndex] as any).mes === 'string') {
            (copyMessages[foundIndex] as any).mes = mergedContent;
          }
          continue;
        }

        const rawTerminalAssistantHeader = speakerName ? `${speakerName}:` : header || 'Tracker:';
        const rawTerminalAssistantPrefix = speakerName ? `${speakerName}:\n` : prefix || 'Tracker:\n';
        const rawTerminalAssistantSuffix = terminalAssistantReplyLabel ? `\n${terminalAssistantReplyLabel}:` : '';
        const rawTerminalAssistantContent = needsRawTerminalAssistantSnapshot
          ? wrapInCodeFence
            ? `${rawTerminalAssistantHeader}\n\`\`\`${lang}\n${text}\n\`\`\`${rawTerminalAssistantSuffix}`
            : `${rawTerminalAssistantPrefix}${text}${rawTerminalAssistantSuffix}`
          : undefined;
        const embeddedContent = rawTerminalAssistantContent ?? content;

        const embeddedTrackerMessage = {
          content: embeddedContent,
          role: embedRole,
          // These flags are used by SillyTavern Message objects; harmless for ChatMessage.
          is_user: embedRole === 'user',
          is_system: embedRole === 'system',
          ...(!needsRawTerminalAssistantSnapshot && speakerName ? { name: speakerName } : {}),
          ...(needsRawTerminalAssistantSnapshot ? { ignoreInstruct: true } : {}),
          mes: embeddedContent,
          extra: embedRole === 'system' ? { type: 'narrator' } : {},
        } as unknown as T;
        // Keep the marker off the serialized payload while still letting
        // tracker-generation-only role normalization distinguish injected snapshots.
        Object.defineProperty(embeddedTrackerMessage, EMBEDDED_TRACKER_SNAPSHOT_MARKER, {
          value: true,
        });
        copyMessages.splice(
          insertionIndex + 1,
          0,
          embeddedTrackerMessage,
        );
      }
    }
  }
  return copyMessages;
}

/**
 * Rewrites only conversation turns for tracker-generation requests while preserving
 * system messages and any speaker attribution stored on the message objects.
 */
export function normalizeTrackerGenerationConversationRoles<
  T extends {
    role: string;
  },
>(
  messages: T[],
  settings: Pick<TrackerModuleSettings, 'trackerGenerationConversationRoleMode'>,
): T[] {
  if ((settings.trackerGenerationConversationRoleMode ?? 'preserve') !== 'all_assistant') {
    return messages;
  }

  return messages.map((message) => {
    if (message.role !== 'user' || (message as any)[EMBEDDED_TRACKER_SNAPSHOT_MARKER] === true) {
      return message;
    }

    return {
      ...message,
      role: 'assistant',
    } as T;
  });
}

// Mirrors SillyTavern's assistant-opening alignment behavior so instruct-mode
// text-completion prompts still begin with a user turn after leading system text.
function insertUserAlignmentMessage<
  T extends {
    role: string;
    content: string;
    name?: string;
  },
>(
  messages: T[],
  options: {
    userAlignmentMessage?: string;
    userName?: string;
  },
): T[] {
  const alignmentMessage = options.userAlignmentMessage?.trim();
  if (!alignmentMessage) {
    return messages;
  }

  const firstNonSystemIndex = messages.findIndex((message) => message.role !== 'system');
  if (firstNonSystemIndex === -1 || messages[firstNonSystemIndex].role !== 'assistant') {
    return messages;
  }

  const userName = options.userName?.trim();
  return [
    ...messages.slice(0, firstNonSystemIndex),
    {
      role: 'user',
      content: alignmentMessage,
      ...(userName ? { name: userName } : {}),
    } as T,
    ...messages.slice(firstNonSystemIndex),
  ];
}

/**
 * Reduces prompt messages to the fields the generator request actually needs.
 * This keeps SillyTavern/UI metadata and zTracker's temporary discovery markers
 * out of tracker-generation requests while preserving instruct-relevant speaker attribution.
 */
export function sanitizeMessagesForGeneration<
  T extends {
    role: string;
    content: string;
    name?: string;
    ignoreInstruct?: boolean;
    source?: { name?: string };
  },
>(
  messages: T[],
  options: {
    inlineNamesIntoContent?: boolean;
    userAlignmentMessage?: string;
    userName?: string;
  } = {},
): Array<{ role: string; content: string; name?: string; ignoreInstruct?: boolean }> {
  const alignedMessages = insertUserAlignmentMessage(messages, options);

  return alignedMessages.map((message) => {
    const name = normalizePromptSpeakerName(message.name) ?? normalizePromptSpeakerName(message.source?.name);
    const shouldInlineName =
      !!options.inlineNamesIntoContent &&
      !!name &&
      (message.role === 'assistant' || message.role === 'user');
    const contentAlreadyHasSpeakerPrefix =
      !!name &&
      message.content.startsWith(`${name}:`);
    const content = shouldInlineName && !contentAlreadyHasSpeakerPrefix ? `${name}: ${message.content}` : message.content;

    return {
      role: message.role,
      content,
      ...(!shouldInlineName && name ? { name } : {}),
      ...(typeof message.ignoreInstruct === 'boolean' ? { ignoreInstruct: message.ignoreInstruct } : {}),
    };
  });
}

/**
 * Collapses consecutive leading system messages into one block so text-completion
 * prompt assembly can run them through SillyTavern's story-string wrapper.
 */
export function extractLeadingSystemPrompt<
  T extends {
    role: string;
    content: string;
  },
>(
  messages: T[],
): { systemPrompt?: string; remainingMessages: T[] } {
  const firstNonSystemIndex = messages.findIndex((message) => message.role !== 'system');
  if (firstNonSystemIndex === 0) {
    return { remainingMessages: [...messages] };
  }

  const systemMessages = (firstNonSystemIndex === -1 ? messages : messages.slice(0, firstNonSystemIndex))
    .map((message) => message.content.trim())
    .filter((content) => content.length > 0);

  return {
    ...(systemMessages.length > 0 ? { systemPrompt: systemMessages.join('\n\n') } : {}),
    remainingMessages: firstNonSystemIndex === -1 ? [] : messages.slice(firstNonSystemIndex),
  };
}

export interface ApplyTrackerUpdateOptions {
  moduleId?: string;
  trackerData: unknown;
  trackerHtml: string;
  /** Additional fields to store on message.extra[EXTENSION_KEY] (besides value/html). */
  extensionData?: Record<string, unknown>;
  render: (moduleId?: string) => void;
}

/**
 * Applies a tracker update to a message and attempts to render it.
 *
 * If rendering throws, the message is rolled back to the prior state (if any).
 * This is used to enforce "fail fast" behavior for strict templates.
 */
export function applyTrackerUpdateAndRender(
  message: { extra?: Record<string, any> } | undefined,
  options: ApplyTrackerUpdateOptions,
): () => void {
  if (!message) {
    throw new Error('applyTrackerUpdateAndRender: message is required');
  }
  if (!options?.render) {
    throw new Error('applyTrackerUpdateAndRender: render callback is required');
  }

  const hadExisting = !!message.extra?.[EXTENSION_KEY];
  const previousValue = hadExisting ? structuredClone(message.extra?.[EXTENSION_KEY]) : undefined;
  const rollback = () => {
    if (hadExisting) {
      message.extra = message.extra || {};
      message.extra[EXTENSION_KEY] = structuredClone(previousValue);
      return;
    }

    if (message.extra) {
      delete message.extra[EXTENSION_KEY];
    }
  };

  message.extra = message.extra || {};
  const moduleId = options.moduleId ?? DEFAULT_MODULE_ID;
  const trackerRecord = getTrackerModuleRecord(message, moduleId, true)!;
  const extensionData = message.extra[EXTENSION_KEY] as Record<string, any>;

  if (options.extensionData) {
    for (const [key, value] of Object.entries(options.extensionData)) {
      if (value === undefined) {
        delete trackerRecord[key];
        continue;
      }

      trackerRecord[key] = value;
    }
  }
  trackerRecord[CHAT_MESSAGE_SCHEMA_VALUE_KEY] = options.trackerData;
  trackerRecord[CHAT_MESSAGE_SCHEMA_HTML_KEY] = options.trackerHtml;
  if (moduleId === DEFAULT_MODULE_ID) {
    mirrorDefaultModuleRecord(extensionData, trackerRecord);
  }
  warnOnDependentArrayMismatches(
    options.trackerData,
    trackerRecord[CHAT_MESSAGE_PARTS_META_KEY] as Record<string, any> | undefined,
  );

  try {
    options.render(moduleId);
  } catch (error) {
    rollback();
    throw error;
  }

  return rollback;
}

// Warns when a dependent detail array is missing entries for identifiers declared in its source array.
function warnOnDependentArrayMismatches(
  trackerData: unknown,
  partsMeta: Record<string, { idKey?: string; dependsOn?: string[] }> | undefined,
): void {
  if (!trackerData || typeof trackerData !== 'object' || !partsMeta) {
    return;
  }

  for (const [partKey, meta] of Object.entries(partsMeta)) {
    const dependsOn = Array.isArray(meta?.dependsOn) ? meta.dependsOn : [];
    if (dependsOn.length === 0) {
      continue;
    }

    const detailItems = (trackerData as Record<string, any>)[partKey];
    if (!Array.isArray(detailItems)) {
      continue;
    }

    const idKey = typeof meta?.idKey === 'string' && meta.idKey.trim() ? meta.idKey.trim() : 'name';
    const availableIds = new Set(
      detailItems
        .map((item) => (item && typeof item === 'object' ? item[idKey] : undefined))
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0),
    );

    for (const dependencyKey of dependsOn) {
      const sourceItems = (trackerData as Record<string, any>)[dependencyKey];
      if (!Array.isArray(sourceItems)) {
        continue;
      }

      const missingIds = sourceItems
        .map((item) => {
          if (typeof item === 'string') return item.trim();
          if (item && typeof item === 'object' && typeof item[idKey] === 'string') return item[idKey].trim();
          return '';
        })
        .filter((value) => value.length > 0 && !availableIds.has(value));

      if (missingIds.length > 0) {
        console.warn('zTracker: dependent array mismatch', {
          partKey,
          dependsOn: dependencyKey,
          idKey,
          missingIds,
        });
      }
    }
  }
}
