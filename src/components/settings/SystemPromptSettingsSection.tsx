import { FC, useRef } from 'react';
import { STPresetSelect, PresetItem } from 'sillytavern-utils-lib/components/react';
import { st_echo } from 'sillytavern-utils-lib/config';
import { TrackerModuleSettings, mergeSystemPrompt } from '../../config.js';
import type { SettingsSectionProps, SettingsUpdateGlobal } from './settings-shared.js';

const SYSTEM_PROMPT_SOURCE_TITLE =
  "Choose which system prompt zTracker uses: SillyTavern's currently active one, the one recorded in this Module's saved connection profile, or an entry from zTracker's own system prompt library. This only selects the system prompt - instruct, context and sampler presets follow the Module's connection.";

const WARNING_STYLE = { color: 'var(--warning-color, #f0ad4e)' };

/**
 * System Prompt Source selector. In library mode it also shows the shared library selector
 * (create / rename / delete) and an editor for the selected entry. The library is global, so entry
 * edits go through `updateGlobal`; only the selected key is written to the Module.
 */
export const SystemPromptSettingsSection: FC<
  SettingsSectionProps & { updateGlobal: SettingsUpdateGlobal; moduleId: string }
> = ({ settings, updateAndRefresh, updateGlobal, moduleId }) => {
  // The widget reports a delete as onChange(neighbour); nothing may be pre-selected after one.
  const ignoreNextChange = useRef(false);
  const library = settings.systemPrompts ?? {};
  // Rebuilt every render: the library object is edited in place, so a memo keyed on it would go stale.
  // The leading placeholder makes "nothing selected" visible instead of the select showing the first entry.
  const items: PresetItem[] = [
    { value: '', label: '(none selected)' },
    ...Object.entries(library).map(([value, entry]) => ({ value, label: entry.name })),
  ];
  const key = settings.trackerSystemPromptKey;
  const entry = key ? library[key] : undefined;
  const usersOf = (promptKey: string): string[] =>
    (settings.modules ?? [])
      .filter((module) => module.id !== moduleId && module.systemPrompt.mode === 'library' && module.systemPrompt.promptKey === promptKey)
      .map((module) => module.name);
  const otherUsers = entry ? usersOf(key) : [];

  const selectKey = (promptKey: string) =>
    updateAndRefresh((s) => {
      s.trackerSystemPromptKey = promptKey;
    });

  return (
    <div className="setting-row">
      <label title={SYSTEM_PROMPT_SOURCE_TITLE}>System Prompt Source</label>
      <select
        className="text_pole"
        title={SYSTEM_PROMPT_SOURCE_TITLE}
        value={settings.trackerSystemPromptMode}
        onChange={(e) =>
          updateAndRefresh((s) => {
            s.trackerSystemPromptMode = e.target.value as TrackerModuleSettings['trackerSystemPromptMode'];
          })
        }
      >
        <option value="profile">From active SillyTavern presets</option>
        <option value="selected" title="Uses only the system prompt recorded in this Module's saved connection profile. Instruct, context and sampler presets always follow the Module's connection, not this setting.">
          From connection profile presets
        </option>
        <option value="library" title="Uses a system prompt stored in zTracker itself, so nothing is added to SillyTavern's own system prompt list.">
          From zTracker library
        </option>
      </select>

      {settings.trackerSystemPromptMode === 'library' && (
        <>
          <label title="Which zTracker library system prompt this Module uses. Entries can be shared between Modules.">System prompt</label>
          <STPresetSelect
            label="System prompt"
            items={items}
            value={entry ? key : ''}
            readOnlyValues={['']}
            onChange={(newValue) => {
              if (ignoreNextChange.current) {
                ignoreNextChange.current = false;
                return;
              }
              if (newValue === '' || (newValue && library[newValue])) selectKey(newValue);
            }}
            // Create, rename and delete write the library themselves (stable keys), so the list report is not needed.
            onItemsChange={() => undefined}
            enableCreate
            enableRename
            enableDelete
            onCreate={(name) => {
              let created = { value: '', label: name };
              updateGlobal((g) => {
                g.systemPrompts ??= {};
                const newKey = mergeSystemPrompt(g.systemPrompts, { name, content: '' });
                created = { value: newKey, label: g.systemPrompts[newKey].name };
                const module = g.modules.find((candidate) => candidate.id === moduleId);
                if (module) module.systemPrompt.promptKey = newKey;
              });
              return { confirmed: true, value: created };
            }}
            onRename={(oldKey, newName) => {
              if (Object.entries(library).some(([otherKey, other]) => otherKey !== oldKey && other.name === newName)) {
                void st_echo('warning', `A system prompt named "${newName}" already exists.`);
                return { confirmed: false };
              }
              updateGlobal((g) => {
                if (g.systemPrompts?.[oldKey]) g.systemPrompts[oldKey].name = newName;
              });
              return { confirmed: true, value: { value: oldKey, label: newName } };
            }}
            onDelete={(deleteKey) => {
              const others = usersOf(deleteKey);
              if (others.length > 0) {
                const name = library[deleteKey]?.name ?? deleteKey;
                void st_echo('warning', `"${name}" is still used by: ${others.join(', ')}. Select another prompt in that Module first.`);
                return false;
              }
              updateGlobal((g) => {
                delete g.systemPrompts?.[deleteKey];
                // Also Modules on another source that remember the key, so it can never reattach to a later entry with the same slug.
                for (const module of g.modules) if (module.systemPrompt.promptKey === deleteKey) module.systemPrompt.promptKey = '';
              });
              ignoreNextChange.current = true;
              return true;
            }}
          />
          {entry && (
            <>
              {otherUsers.length > 0 && <small>Also used by: {otherUsers.join(', ')} - edits apply to both.</small>}
              <textarea
                className="text_pole"
                style={{ width: '100%', resize: 'vertical' }}
                rows={8}
                title="The text of the selected library system prompt. Saved as you type."
                value={entry.content}
                onChange={(e) =>
                  updateGlobal((g) => {
                    if (g.systemPrompts?.[key]) g.systemPrompts[key].content = e.target.value;
                  })
                }
              />
            </>
          )}
          {(!entry || !entry.content.trim()) && (
            <small style={WARNING_STYLE}>Select or create a system prompt with text before generating trackers.</small>
          )}
        </>
      )}
    </div>
  );
};
