import React from 'react';
import { createRoot } from 'react-dom/client';
import { settingsManager, ZTrackerSettings } from './components/Settings.js';
import Handlebars from 'handlebars';
import { Generator } from 'sillytavern-utils-lib';
import { st_echo } from 'sillytavern-utils-lib/config';
import { createTrackerActions, type TrackerActions } from './ui/tracker-actions.js';
import { initializeGlobalUI } from './ui/ui-init.js';
import { initializeSlashCommands } from './ui/slash-commands.js';
import { initializeStartupSettings } from './startup.js';
import { isScriptRunning } from './post-generation-script.js';
import {
  renderTracker,
} from './tracker.js';

// --- Constants and Globals ---
const globalContext = SillyTavern.getContext();
const generator = new Generator();
const pendingRequests = new Map<number, string>();
const renderTrackerWithDeps = (messageId: number, moduleId?: string) =>
  renderTracker(messageId, { context: globalContext, document, handlebars: Handlebars, settings: settingsManager.getSettings(), moduleId, isScriptRunning });

// --- Handlebars Helper ---
if (!Handlebars.helpers['join']) {
  Handlebars.registerHelper('join', function (array: any, separator: any) {
    if (Array.isArray(array)) {
      return array.join(typeof separator === 'string' ? separator : ', ');
    }
    return '';
  });
}

// --- Core Logic Functions (ported from original index.ts) ---

// --- Main Application Entry ---

function renderReactSettings(actions: Pick<TrackerActions, 'testGrammarSchemaEnforcement' | 'requestWithActiveConnection' | 'getActiveConnectionLabel'>) {
  const settingsContainer = document.getElementById('extensions_settings');
  if (!settingsContainer) {
    console.error('zTracker: Extension settings container not found.');
    return;
  }

  let reactRootEl = document.getElementById('ztracker-react-settings-root');
  if (!reactRootEl) {
    reactRootEl = document.createElement('div');
    reactRootEl.id = 'ztracker-react-settings-root';
    settingsContainer.appendChild(reactRootEl);
  }

  const root = createRoot(reactRootEl);
  root.render(
    <React.StrictMode>
      <ZTrackerSettings
        testGrammarSchemaEnforcement={actions.testGrammarSchemaEnforcement}
        requestWithActiveConnection={actions.requestWithActiveConnection}
        getActiveConnectionLabel={actions.getActiveConnectionLabel}
      />
    </React.StrictMode>,
  );
}

async function main(isFreshInstall: boolean) {
  // Branch selection (fresh-install seeding vs. legacy-settings migration) lives in
  // src/startup.ts so it can be unit-tested; this entrypoint is never imported in tests.
  await initializeStartupSettings({ isFreshInstall, settingsManager, importMetaUrl: import.meta.url });

  const actions = createTrackerActions({
    globalContext,
    settingsManager,
    generator,
    pendingRequests,
    renderTrackerWithDeps,
    importMetaUrl: import.meta.url,
  });

  renderReactSettings(actions);
  initializeGlobalUI({
    globalContext,
    settingsManager,
    actions,
    renderTrackerWithDeps,
  });
  initializeSlashCommands({ globalContext, settingsManager, actions });
}

settingsManager
  .initializeSettings()
  .then((result) => main(result.oldSettings === null))
  .catch((error) => {
    console.error(error);
    st_echo('error', 'zTracker data migration failed. Check console for details.');
  });

