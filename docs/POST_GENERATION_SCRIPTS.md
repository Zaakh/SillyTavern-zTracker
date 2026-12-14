# After-generation scripts

A Module can run an [STscript](https://docs.sillytavern.app/usage/st-script/) after each successful **full** generation. The driving use case is the **Image Prompt (MOSS)** Module: its `imagePrompt` is rendered by ComfyUI through SillyTavern's Image Generation extension, and the picture is shown inside the tracker block.

```
full generation OK -> tracker saved -> script runs (not awaited)
   /sd quiet=true {{var::data.imagePrompt}}  -> "user/images/Mira/Mira_1.png"
   -> stored as scriptResult on the tracker -> {{scriptResult}} in the HTML template shows it
```

## 1. Prerequisites: ComfyUI and Image Generation

1. Start ComfyUI and note its URL (for example `http://127.0.0.1:8188`).
2. In ComfyUI, build the workflow you want and export it with **Save (API Format)**. In the exported JSON, put the placeholder `"%prompt%"` where the positive prompt text goes (and `"%negative_prompt%"` for the negative one).
3. In SillyTavern open **Extensions -> Image Generation**, set **Source** to **ComfyUI**, enter the URL, and **Connect**.
4. Open the workflow editor there, create a workflow, and paste the API-format JSON. Select it.
5. Test it with `/sd quiet=true a red apple` in the chat box. The command should return a path such as `user/images/<name>/<file>.png` and post nothing to the chat.

## 2. Module setup

Enable the **Character Appearance** and **Image Prompt (MOSS)** Modules (they ship with a fresh install, disabled; otherwise import `templates/modules/character-appearance.json` first, then `templates/modules/image-prompt-moss.json`). Image Prompt's HTML template already contains the image block (see section 4).

In the Module editor, **Tracker Generation -> After-generation script**:

1. The Module ships with the script `/sd quiet=true {{var::data.imagePrompt}}`, disabled. Review it, then tick **Run after full generation**. The section shows "Defined, not active" until you do.
2. Older installs whose Image Prompt Module has no script: paste the script above into the field, or re-import `templates/modules/image-prompt-moss.json`. An older Subject Appearance Module keeps whatever script it has; its `imagePrompt` field works with the same script.

An imported Module keeps its script text but arrives **disabled**, so a file can never run commands unasked.

## 3. The script and its variables

The script is plain STscript. The tracker is passed in as **scope variables** and is never pasted into the script text, so tracker values containing `|`, `{{` or `/` cannot change your commands. Read them with `{{var::name}}`.

| Variable | Value |
| --- | --- |
| `ztracker_message_id` | Index of the tracked message |
| `ztracker_module_id` | Module id |
| `ztracker_module_name` | Module name |
| `ztracker_data` | The whole tracker as JSON text |
| `data.<path>` | Every leaf field, for example `data.imagePrompt`, `data.subject` |
| `data.<path>` (array) | An array field as JSON text; its items are also `data.<path>.0`, `data.<path>.1`, ... |

SillyTavern itself turns numeric-looking values back into numbers when you read them, so `007` arrives as `7`. The script's final pipe value is stored as the result.

## 4. HTML: showing the result

The template receives `scriptResult` next to `data`. It is always defined (an empty string when there is no result), so strict templates never fail on it:

```html
{{#if scriptResult}}<img class="ztracker-script-image" src="{{scriptResult}}" alt="{{data.subject}}">{{/if}}
```

`scriptResult` only holds a **relative path or a same-origin URL**; anything else (another host, `javascript:`, `data:`) becomes empty. The Image Prompt (MOSS) template places the image after the Subject row and before the copyable prompt block.

## 5. Running it

- **Automatically** after every successful full generation: the toolbar regenerate control, Auto Mode and `/ztracker-generate`. The script is not awaited, so it never delays the next Module or the chat reply.
- **Not** after part, array-item or field regeneration, cleanup, or manual edits.
- **On demand:** the **Run script** (play) icon in the tracker block's controls, shown only when the Module has an enabled, non-empty script. It runs against the data currently stored, so after editing a detail you can re-render on purpose. The icon spins while a run is in progress; **clicking the spinning icon cancels the run** and keeps the previous result. `/sd` stops at once; other commands finish their current step first (for example a running `/delay` runs to its end).
- The old image stays until the new one is ready. An empty result clears it.
- `/abort` ends the script without an error and keeps the previous result.
- A run uses the data as it was when it started. If you regenerate the tracker while a run is still going, that run's result is dropped as stale and the script runs **once more** on the new data when it finishes. That extra run never schedules another one, so a script that regenerates its own Module cannot loop.

## 6. Variant: post the image as a chat message

Drop `quiet=true`: `/sd {{var::data.imagePrompt}}`. The Image Generation extension then posts a message with the picture. The final pipe is typically empty, so no image appears inside the tracker block.

## 7. Troubleshooting

- **No image in the block:** run `/echo {{var::data.imagePrompt}}` as the script to confirm the variable has text. Check that `/sd` is called with `quiet=true` and returns a relative path; an absolute URL on another host is rejected on purpose.
- **Error toast naming the Module:** the script had a parse or execution error. The tracker and the earlier result are unchanged. Fix the script and click Run script.
- **Nothing runs after import:** imported scripts are disabled; tick **Run after full generation**.
- **Script hangs (spinning icon never stops):** click the spinning icon to cancel; it takes effect at the next command boundary (immediately for `/sd`). There is no automatic timeout.
- **Power:** a script can do anything a Quick Reply can (send messages, call APIs). Only enable scripts you trust.
