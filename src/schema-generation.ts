/**
 * Pure logic for LLM-assisted Module authoring (openspec: add-llm-schema-generation): prompt
 * builders, reply extraction, the lint-driven schema repair loop, and the two-request prompts
 * generator. Import-safe: the model call is injected as `request`, so Jest needs no host and the
 * UI layer owns connection, reasoning stripping and persistence.
 */
import { insertSystemPromptEntry, type ExtensionSettings, type PromptEngineeringMode } from './config.js';
import { isAbortError } from './llm-actions.js';
import { tryParseJsonWithRepair } from './parser/json.js';
import { lintSchemaDialect, type SchemaDialectFinding } from './schema-dialect-lint.js';
import { PROMPT_SCHEMA_KEYWORD_ALLOWLIST } from './schema-to-example.js';

export interface GenerationMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Sends one request through the active connection and resolves to the reply text (reasoning already stripped). */
export type GenerationRequest = (messages: GenerationMessage[], overridePayload?: Record<string, unknown>) => Promise<string>;

/** A few-shot example: a short authored brief paired with the artifacts that satisfy it. */
export interface GenerationExample {
  brief: string;
  schema: unknown;
  systemPrompt: string;
  prompt: string;
}

export const MAX_SCHEMA_ATTEMPTS = 3;

/** Deliberately loose: strict structured output cannot express arbitrary property names, so this only nudges the model toward a schema-shaped object. */
const LOOSE_SCHEMA_META = {
  name: 'TrackerSchema',
  strict: false,
  value: {
    type: 'object',
    properties: {
      type: { type: 'string' },
      properties: { type: 'object' },
      required: { type: 'array', items: { type: 'string' } },
      items: { type: 'object' },
    },
    required: ['type'],
  },
};

/** Name of the library entry that Generate prompts creates for a Module (suffixed by the library when taken). */
export function getGeneratedPromptName(moduleName: string): string {
  return `${moduleName} (generated)`;
}

/**
 * Applies reviewed Generate-prompts output to the Module with the captured id: the system prompt always
 * becomes a NEW library entry (never reused or overwritten, so Modules sharing an older entry are
 * untouched), selected for the Module together with the base prompt. Touches no SillyTavern state.
 */
export function applyGeneratedPromptsToSettings(
  settings: ExtensionSettings,
  moduleId: string,
  generated: { systemPrompt: string; prompt: string },
): void {
  const module = settings.modules.find((candidate) => candidate.id === moduleId);
  if (!module) throw new Error('The Module was removed while prompts were being generated.');
  settings.systemPrompts ??= {};
  const promptKey = insertSystemPromptEntry(settings.systemPrompts, {
    name: getGeneratedPromptName(module.name),
    content: generated.systemPrompt,
  });
  module.systemPrompt = { mode: 'library', promptKey, savedName: '', content: '' };
  module.prompts = { ...module.prompts, prompt: generated.prompt };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Generation cancelled', 'AbortError');
}

/** Teaches the model the dialect the extension honors, derived from the same allowlist the lint reports against. */
export function buildDialectCheatSheet(): string {
  return [
    'The schema must be a single JSON Schema object (draft-07 style) using ONLY these keywords; every other keyword is silently dropped before the tracker model sees it:',
    PROMPT_SCHEMA_KEYWORD_ALLOWLIST.join(', '),
    '',
    'Rules:',
    '- Use "properties" and "required" on objects, "items" on arrays. List every field in "required".',
    '- Give every field a "description" saying what to put in it.',
    '- Do NOT use $ref, $defs, oneOf, anyOf, allOf or patternProperties; inline every shape instead.',
    '- Omit "additionalProperties".',
    '- An array of objects needs a unique string field (named "name", or declare it with "x-ztracker-idKey") so single items can be regenerated.',
    '- Never wrap a single value in an array or object; use the value directly. Use an array of objects only when items have two or more fields. Prefer one array with a "kind" field over several arrays with the same item shape.',
    '- "x-ztracker-dependsOn" (top-level fields only) lists other top-level fields that must be generated first.',
    '- Do not copy the example field names unless the brief calls for them; design fields for the brief.',
  ].join('\n');
}

function formatExamples(examples: GenerationExample[], pick: (example: GenerationExample) => string): string {
  return examples
    .filter((example) => pick(example).trim())
    .map((example, index) => `### Example ${index + 1}\nBrief: ${example.brief}\n${pick(example)}`)
    .join('\n\n');
}

/** The user-editable lead of the schema system prompt; the dialect rules and examples are always appended. */
export const DEFAULT_SCHEMA_INSTRUCTION =
  'You design JSON Schemas for a roleplay tracker. Reply with ONLY the JSON Schema object: no prose, no code fence, no reasoning.';

export function buildSchemaMessages(
  brief: string,
  examples: GenerationExample[],
  instruction: string = DEFAULT_SCHEMA_INSTRUCTION,
): GenerationMessage[] {
  return [
    {
      role: 'system',
      content: [
        instruction.trim() || DEFAULT_SCHEMA_INSTRUCTION,
        '',
        buildDialectCheatSheet(),
        '',
        formatExamples(examples, (example) => `Schema:\n${JSON.stringify(example.schema)}`),
      ].join('\n'),
    },
    { role: 'user', content: `Brief: ${brief.trim()}\n\nWrite the schema for this tracker.` },
  ];
}

function formatFindings(findings: SchemaDialectFinding[]): string {
  return findings.map((finding) => `- [${finding.severity}] ${finding.path}: ${finding.message}`).join('\n');
}

/** Continues the conversation: the previous reply, then the failure or findings to fix. */
export function buildRepairMessages(
  previous: GenerationMessage[],
  reply: string,
  problem: { unparseable: true } | { findings: SchemaDialectFinding[] },
): GenerationMessage[] {
  const feedback =
    'findings' in problem
      ? `That schema has problems:\n${formatFindings(problem.findings)}\n\nFix them and reply with ONLY the corrected JSON Schema object.`
      : 'That reply was not valid JSON. Reply with ONLY the complete JSON Schema object, no prose and no code fence.';
  return [...previous, { role: 'assistant', content: reply }, { role: 'user', content: feedback }];
}

const SELF_SUFFICIENT_RULE =
  'The text must be self-sufficient: do not refer to rules, formats or examples "later in the conversation" or elsewhere, because nothing else describes this tracker. Reply with ONLY the text.';

export type PromptsKind = 'system' | 'base';

/** The user-editable lead of each prompts request; the self-sufficient rule and examples are always appended. */
export const DEFAULT_PROMPTS_INSTRUCTIONS: Record<PromptsKind, string> = {
  system:
    'You write a system prompt for the model that fills in this tracker (its role, how to treat the transcript as data, how to carry forward previous values).',
  base: 'You write the base task prompt for this tracker (the instruction sent with the schema each time the tracker is updated).',
};

export function buildPromptsMessages(
  kind: PromptsKind,
  brief: string,
  schema: unknown,
  examples: GenerationExample[],
  instruction: string = DEFAULT_PROMPTS_INSTRUCTIONS[kind],
): GenerationMessage[] {
  return [
    {
      role: 'system',
      content: [
        instruction.trim() || DEFAULT_PROMPTS_INSTRUCTIONS[kind],
        SELF_SUFFICIENT_RULE,
        '',
        formatExamples(examples, (example) => `Text:\n${kind === 'system' ? example.systemPrompt : example.prompt}`),
      ].join('\n'),
    },
    { role: 'user', content: `Brief: ${brief.trim()}\n\nSchema:\n${JSON.stringify(schema)}\n\nWrite the ${kind === 'system' ? 'system prompt' : 'base prompt'}.` },
  ];
}

/**
 * Pulls the schema object out of a reply: every balanced `{...}` that parses as an object is a
 * candidate and the longest wins, so braces in leftover reasoning or prose never beat the real
 * (outermost) schema. Falls back to the shared JSON repair pipeline for near-miss JSON.
 */
export function extractSchemaFromReply(reply: string): Record<string, unknown> | undefined {
  let best: { text: string; value: Record<string, unknown> } | undefined;
  for (let start = reply.indexOf('{'); start !== -1; start = reply.indexOf('{', start + 1)) {
    const end = findBalancedEnd(reply, start);
    if (end === undefined) continue;
    const text = reply.slice(start, end + 1);
    try {
      const value = JSON.parse(text);
      if (value && typeof value === 'object' && !Array.isArray(value) && (!best || text.length > best.text.length)) {
        best = { text, value };
      }
    } catch {
      // not valid on its own; try the next opening brace
    }
  }
  if (best) return best.value;

  try {
    const repaired = tryParseJsonWithRepair(reply);
    return repaired && typeof repaired === 'object' && !Array.isArray(repaired) ? (repaired as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

function findBalancedEnd(text: string, start: number): number | undefined {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === '\\') index += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}' && --depth === 0) return index;
  }
  return undefined;
}

export interface SchemaGenerationResult {
  /** The best parseable attempt, absent when nothing parsed. */
  schema?: Record<string, unknown>;
  /** Findings of the kept attempt (empty when clean). */
  findings: SchemaDialectFinding[];
  /** Replies received from the model; the structured-output fallback re-send is not counted. */
  attempts: number;
  parsed: boolean;
  /** A request failed after at least one parseable attempt; the best attempt above is still returned. */
  error?: string;
}

function countSeverity(findings: SchemaDialectFinding[], severity: SchemaDialectFinding['severity']): number {
  return findings.filter((finding) => finding.severity === severity).length;
}

function countWrappers(findings: SchemaDialectFinding[]): number {
  return findings.filter((finding) => finding.kind === 'wrapper').length;
}

/** Brief -> lint-checked schema, repairing from findings for at most MAX_SCHEMA_ATTEMPTS replies. */
export async function generateSchemaFromBrief(options: {
  brief: string;
  mode: PromptEngineeringMode;
  grammarEnabled: boolean;
  examples: GenerationExample[];
  request: GenerationRequest;
  signal?: AbortSignal;
  /** Replaces the default instruction lead of the system prompt. */
  instruction?: string;
}): Promise<SchemaGenerationResult> {
  const { brief, mode, grammarEnabled, examples, request, signal } = options;
  let messages = buildSchemaMessages(brief, examples, options.instruction);
  let override: Record<string, unknown> | undefined = { json_schema: LOOSE_SCHEMA_META };
  let best: { schema: Record<string, unknown>; findings: SchemaDialectFinding[] } | undefined;
  let attempts = 0;

  while (attempts < MAX_SCHEMA_ATTEMPTS) {
    throwIfAborted(signal);

    let reply: string;
    try {
      reply = await request(messages, override);
    } catch (error) {
      if (isAbortError(error)) throw error;
      if (override && attempts === 0) {
        // Backend rejected structured output: drop it for the rest of the run and re-send once, uncounted.
        override = undefined;
        throwIfAborted(signal);
        reply = await request(messages);
      } else if (best) {
        // E.g. a repair that no longer fits the context window: keep what we already have.
        return { schema: best.schema, findings: best.findings, attempts, parsed: true, error: error instanceof Error ? error.message : String(error) };
      } else {
        throw error;
      }
    }
    attempts += 1;

    const schema = extractSchemaFromReply(reply);
    if (!schema) {
      messages = buildRepairMessages(messages, reply, { unparseable: true });
      continue;
    }

    const findings = lintSchemaDialect(schema, mode, grammarEnabled);
    const errors = countSeverity(findings, 'error');
    const warnings = countSeverity(findings, 'warning');
    const wrappers = countWrappers(findings);
    const bestErrors = best ? countSeverity(best.findings, 'error') : Infinity;
    const bestWarnings = best ? countSeverity(best.findings, 'warning') : Infinity;
    const bestWrappers = best ? countWrappers(best.findings) : Infinity;
    if (
      errors < bestErrors ||
      (errors === bestErrors && (warnings < bestWarnings || (warnings === bestWarnings && wrappers <= bestWrappers)))
    ) {
      best = { schema, findings };
    }

    if (errors + warnings + wrappers === 0) break;
    messages = buildRepairMessages(messages, reply, { findings: findings.filter((finding) => finding.severity !== 'info' || finding.kind === 'wrapper') });
  }

  return { schema: best?.schema, findings: best?.findings ?? [], attempts, parsed: !!best };
}

/** Brief + schema -> system prompt and base prompt. All-or-nothing: any failure or empty text throws. */
export async function generatePromptsFromBrief(options: {
  brief: string;
  schema: unknown;
  examples: GenerationExample[];
  request: GenerationRequest;
  signal?: AbortSignal;
  /** Replaces the default instruction lead per prompt. */
  instructions?: Partial<Record<PromptsKind, string>>;
  /** Called before each of the two requests, so a UI can show "part N/M". */
  onProgress?: (part: number, total: number) => void;
}): Promise<{ systemPrompt: string; prompt: string }> {
  const { brief, schema, examples, request, signal } = options;
  const results: Record<PromptsKind, string> = { system: '', base: '' };
  const kinds = ['system', 'base'] as const;
  for (const [index, kind] of kinds.entries()) {
    throwIfAborted(signal);
    options.onProgress?.(index + 1, kinds.length);
    results[kind] = (await request(buildPromptsMessages(kind, brief, schema, examples, options.instructions?.[kind]))).trim();
    if (!results[kind]) {
      throw new Error(`The model returned an empty ${kind === 'system' ? 'system prompt' : 'base prompt'}.`);
    }
  }
  return { systemPrompt: results.system, prompt: results.base };
}
