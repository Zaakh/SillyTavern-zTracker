/**
 * Type for the `systemPromptContent` option that patches/sillytavern-utils-lib+1.0.64.patch adds to
 * `buildPrompt`. Delete this file together with the patch once upstream ships the option
 * (see docs/DEVELOPMENT.md, "Temporary sillytavern-utils-lib patch").
 */
import 'sillytavern-utils-lib';

declare module 'sillytavern-utils-lib' {
  interface BuildPromptOptions {
    /** Text used as the system prompt instead of a named host preset; also `{{original}}`, and wins over a character card prompt. */
    systemPromptContent?: string;
  }
}
