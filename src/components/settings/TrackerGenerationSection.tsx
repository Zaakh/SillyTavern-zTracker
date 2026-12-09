import { FC, ReactNode } from 'react';
import { PresetItem } from 'sillytavern-utils-lib/components/react';
import { TrackerModule, TrackerModuleSettings } from '../../config.js';
import type { SchemaDialectFinding } from './schema-editor-state.js';
import { GenerationBehaviorSection } from './GenerationBehaviorSection.js';
import { GenerationPromptTemplatesSection } from './GenerationPromptTemplatesSection.js';
import { PostGenerationScriptSection } from './PostGenerationScriptSection.js';
import { IncludeModulesSection } from './IncludeModulesSection.js';
import { SchemaPresetSection } from './SchemaPresetSection.js';
import type { SettingsUpdateAndRefresh } from './settings-shared.js';
import { SystemPromptSettingsSection } from './SystemPromptSettingsSection.js';
import { WorldInfoPolicySection } from './WorldInfoPolicySection.js';

// Renders settings that control tracker generation, prompt construction, and tracker schema editing.
export const TrackerGenerationSection: FC<{
  settings: TrackerModuleSettings;
  selectedModule: TrackerModule;
  updateAndRefresh: SettingsUpdateAndRefresh;
  updateSelectedModule: (updater: (module: TrackerModule) => void) => void;
  schemaPresetItems: PresetItem[];
  currentChatSchemaPresetKey?: string;
  currentChatSchemaPresetLabel?: string;
  currentChatSchemaPresetStoredKey?: string;
  currentChatSchemaPresetUsesDefault: boolean;
  currentChatSchemaPresetAvailable: boolean;
  currentChatSchemaPresetHasStoredValue: boolean;
  currentChatSchemaPresetHasValidStoredValue: boolean;
  handleSchemaPresetChange: (newValue?: string) => void;
  handleSchemaPresetRename: (currentKey: string, newValue: string) => void;
  handleCurrentChatSchemaPresetChange: (newValue?: string) => void;
  handleSchemaPresetsListChange: (newItems: PresetItem[]) => void;
  schemaText: string;
  schemaTextHasError: boolean;
  schemaTextError?: string;
  schemaTextHasUnsavedChanges: boolean;
  schemaTextCanSave: boolean;
  schemaDialectFindings: SchemaDialectFinding[];
  schemaHtmlText: string;
  schemaHtmlTextHasError: boolean;
  schemaHtmlTextError?: string;
  schemaHtmlTextHasUnsavedChanges: boolean;
  schemaHtmlTextCanSave: boolean;
  schemaJsonPairError?: string;
  schemaHtmlPairError?: string;
  handleSchemaValueChange: (newSchemaText: string) => void;
  handleSchemaHtmlChange: (newHtml: string) => void;
  saveSchemaValue: () => void;
  saveSchemaHtmlValue: () => void;
  restoreSchemaToDefault: () => Promise<void>;
  canGenerateSchemaHtml: boolean;
  generateSchemaHtmlFromSchema: () => void;
  schemaGenerationControls?: ReactNode;
  systemPromptItems: PresetItem[];
  refreshSystemPromptState: () => void;
  showMissingSavedSystemPromptWarning: boolean;
  showSharedSystemPromptWarning: boolean;
  showRecreateSystemPromptAction: boolean;
  recreateModuleSystemPromptPreset: () => void | Promise<void>;
  isRecreatingSystemPrompt: boolean;
  currentGlobalSystemPromptName?: string;
  testGrammarSchemaEnforcement: (moduleId: string) => Promise<{ supported: boolean; message: string }>;
}> = ({
  settings,
  selectedModule,
  updateAndRefresh,
  updateSelectedModule,
  schemaPresetItems,
  currentChatSchemaPresetKey,
  currentChatSchemaPresetLabel,
  currentChatSchemaPresetStoredKey,
  currentChatSchemaPresetUsesDefault,
  currentChatSchemaPresetAvailable,
  currentChatSchemaPresetHasStoredValue,
  currentChatSchemaPresetHasValidStoredValue,
  handleSchemaPresetChange,
  handleSchemaPresetRename,
  handleCurrentChatSchemaPresetChange,
  handleSchemaPresetsListChange,
  schemaText,
  schemaTextHasError,
  schemaTextError,
  schemaTextHasUnsavedChanges,
  schemaTextCanSave,
  schemaDialectFindings,
  schemaHtmlText,
  schemaHtmlTextHasError,
  schemaHtmlTextError,
  schemaHtmlTextHasUnsavedChanges,
  schemaHtmlTextCanSave,
  schemaJsonPairError,
  schemaHtmlPairError,
  handleSchemaValueChange,
  handleSchemaHtmlChange,
  saveSchemaValue,
  saveSchemaHtmlValue,
  restoreSchemaToDefault,
  canGenerateSchemaHtml,
  generateSchemaHtmlFromSchema,
  schemaGenerationControls,
  systemPromptItems,
  refreshSystemPromptState,
  showMissingSavedSystemPromptWarning,
  showSharedSystemPromptWarning,
  showRecreateSystemPromptAction,
  recreateModuleSystemPromptPreset,
  isRecreatingSystemPrompt,
  currentGlobalSystemPromptName,
  testGrammarSchemaEnforcement,
}) => {
  return (
    <>
      <GenerationBehaviorSection settings={settings} updateAndRefresh={updateAndRefresh} />

      <PostGenerationScriptSection key={selectedModule.id} selectedModule={selectedModule} updateModule={updateSelectedModule} />

      <IncludeModulesSection settings={settings} selectedModule={selectedModule} updateAndRefresh={updateAndRefresh} />

      <GenerationPromptTemplatesSection
        settings={settings}
        updateAndRefresh={updateAndRefresh}
        moduleId={selectedModule.id}
        testGrammarSchemaEnforcement={testGrammarSchemaEnforcement}
      />

      <SystemPromptSettingsSection
        settings={settings}
        updateAndRefresh={updateAndRefresh}
        systemPromptItems={systemPromptItems}
        refreshSystemPromptState={refreshSystemPromptState}
        showMissingSavedSystemPromptWarning={showMissingSavedSystemPromptWarning}
        showSharedSystemPromptWarning={showSharedSystemPromptWarning}
        showRecreateSystemPromptAction={showRecreateSystemPromptAction}
        recreateModuleSystemPromptPreset={recreateModuleSystemPromptPreset}
        isRecreatingSystemPrompt={isRecreatingSystemPrompt}
        currentGlobalSystemPromptName={currentGlobalSystemPromptName}
      />

      <SchemaPresetSection
        schemaPresetKey={settings.schemaPreset}
        schemaPresetItems={schemaPresetItems}
        currentChatSchemaPresetKey={currentChatSchemaPresetKey}
        currentChatSchemaPresetLabel={currentChatSchemaPresetLabel}
        currentChatSchemaPresetStoredKey={currentChatSchemaPresetStoredKey}
        currentChatSchemaPresetUsesDefault={currentChatSchemaPresetUsesDefault}
        currentChatSchemaPresetAvailable={currentChatSchemaPresetAvailable}
        currentChatSchemaPresetHasStoredValue={currentChatSchemaPresetHasStoredValue}
        currentChatSchemaPresetHasValidStoredValue={currentChatSchemaPresetHasValidStoredValue}
        handleSchemaPresetChange={handleSchemaPresetChange}
        handleSchemaPresetRename={handleSchemaPresetRename}
        handleCurrentChatSchemaPresetChange={handleCurrentChatSchemaPresetChange}
        handleSchemaPresetsListChange={handleSchemaPresetsListChange}
        schemaText={schemaText}
        schemaTextHasError={schemaTextHasError}
        schemaTextError={schemaTextError}
        schemaTextHasUnsavedChanges={schemaTextHasUnsavedChanges}
        schemaTextCanSave={schemaTextCanSave}
        schemaDialectFindings={schemaDialectFindings}
        schemaHtmlText={schemaHtmlText}
        schemaHtmlTextHasError={schemaHtmlTextHasError}
        schemaHtmlTextError={schemaHtmlTextError}
        schemaHtmlTextHasUnsavedChanges={schemaHtmlTextHasUnsavedChanges}
        schemaHtmlTextCanSave={schemaHtmlTextCanSave}
        schemaJsonPairError={schemaJsonPairError}
        schemaHtmlPairError={schemaHtmlPairError}
        handleSchemaValueChange={handleSchemaValueChange}
        handleSchemaHtmlChange={handleSchemaHtmlChange}
        saveSchemaValue={saveSchemaValue}
        saveSchemaHtmlValue={saveSchemaHtmlValue}
        restoreSchemaToDefault={restoreSchemaToDefault}
        canGenerateSchemaHtml={canGenerateSchemaHtml}
        generateSchemaHtmlFromSchema={generateSchemaHtmlFromSchema}
        schemaGenerationControls={schemaGenerationControls}
      />

      <WorldInfoPolicySection settings={settings} updateAndRefresh={updateAndRefresh} />
    </>
  );
};