import { FC, useState } from 'react';
import type { TrackerModule } from '../../config.js';

const GUIDE_URL = 'https://github.com/Zaakh/SillyTavern-zTracker/blob/main/docs/POST_GENERATION_SCRIPTS.md';

/**
 * Editor for a Module's after-generation STscript (see src/post-generation-script.ts): an enable toggle,
 * the script text, and a reminder of the variables the script receives and the `scriptResult` template value.
 */
export const PostGenerationScriptSection: FC<{
  selectedModule: TrackerModule;
  updateModule: (updater: (module: TrackerModule) => void) => void;
}> = ({ selectedModule, updateModule }) => {
  const config = selectedModule.postGenerationScript;
  // Initial open state only: a controlled `open` would collapse the section when the textarea is emptied mid-edit.
  const [initiallyOpen] = useState(() => !!config?.script);
  const inactive = !!config?.script?.trim() && !config?.enabled;
  const edit = (patch: Partial<NonNullable<TrackerModule['postGenerationScript']>>) =>
    updateModule((module) => {
      module.postGenerationScript = { script: '', enabled: false, ...module.postGenerationScript, ...patch };
    });

  return (
    <details className="setting-row ztracker-post-generation-script" open={initiallyOpen}>
      <summary title="STscript that runs after each successful full generation of this Module, for example to render an image.">
        After-generation script
        {inactive && (
          <>
            {' '}
            <span className="ztracker-module-badge">Defined, not active</span>
          </>
        )}
      </summary>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <input type="checkbox" checked={!!config?.enabled} onChange={(e) => edit({ enabled: e.target.checked })} />
        Run after full generation
      </label>
      {inactive && (
        <div className="notes">
          Script is defined but won't run, and the Run script icon stays hidden, until this is ticked.
        </div>
      )}
      <textarea
        className="text_pole"
        style={{ width: '100%', resize: 'vertical' }}
        rows={4}
        placeholder="Example: /sd quiet=true {{var::data.imagePrompt}}"
        value={config?.script ?? ''}
        onChange={(e) => edit({ script: e.target.value })}
      />
      <small>
        Runs with the power of any Quick Reply (it can send messages and call APIs): only enable scripts you trust. Variables:{' '}
        <code>ztracker_data</code>, <code>data.&lt;path&gt;</code>, <code>ztracker_message_id</code>,{' '}
        <code>ztracker_module_id</code>, <code>ztracker_module_name</code>. In the HTML template, <code>{'{{scriptResult}}'}</code>{' '}
        is the script's final pipe (a relative image path). <a href={GUIDE_URL} target="_blank" rel="noreferrer">Guide</a>
      </small>
    </details>
  );
};
