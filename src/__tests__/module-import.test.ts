/**
 * @jest-environment node
 */

import {
  buildExportedTrackerModule,
  createImportedTrackerModule,
  parseImportedTrackerModule,
} from '../components/settings/module-import.js';
import { createDefaultTrackerModule, defaultSettings, type SystemPromptEntry } from '../config.js';

describe('createImportedTrackerModule World Info allowlist', () => {
  test('converts an old-shape export (name list + UID list) to rows and drops the legacy keys', () => {
    const imported: any = {
      name: 'Old Export',
      generation: { worldInfoAllowlistBookNames: ['Lore A'], worldInfoAllowlistEntryIds: [42] },
    };

    const module = createImportedTrackerModule(imported, []);

    expect(module.generation.worldInfoAllowlist).toEqual([{ book: 'Lore A', activeVia: [], entryIds: [], trigger: 'always' }]);
    expect(module.generation).not.toHaveProperty('worldInfoAllowlistBookNames');
    expect(module.generation).not.toHaveProperty('worldInfoAllowlistEntryIds');
  });

  test('keeps a new-shape allowlist and defaults to an empty one when absent', () => {
    const withRows: any = { name: 'New', generation: { worldInfoAllowlist: [{ book: 'B', activeVia: ['card'], entryIds: [1] }] } };
    expect(createImportedTrackerModule(withRows, []).generation.worldInfoAllowlist).toEqual([
      { book: 'B', activeVia: ['card'], entryIds: [1], trigger: 'always' },
    ]);
    expect(createImportedTrackerModule({ name: 'Bare' } as any, []).generation.worldInfoAllowlist).toEqual([]);
  });
});

describe('transform preset export and import', () => {
  const shipped = () => structuredClone(defaultSettings.transformPresets);
  const edited = () => ({ ...shipped().minimal, name: 'Mine', replacement: '$1 = $2' });
  const moduleSelecting = (key: string) => {
    const module = createDefaultTrackerModule({ id: 'm', name: 'M' });
    module.injection.transformPreset = key;
    return module;
  };

  test('an unmodified built-in embeds nothing', () => {
    const exported = buildExportedTrackerModule(moduleSelecting('minimal'), shipped());

    expect(exported.transformPresetDefinition).toBeUndefined();
    expect(exported.injection?.transformPreset).toBe('minimal');
  });

  test('a custom preset round-trips to another installation with identical formatting', () => {
    const source = { ...shipped(), mine: edited() };
    const payload = JSON.stringify({ version: 1, module: buildExportedTrackerModule(moduleSelecting('mine'), source) });

    const target = shipped();
    const imported = createImportedTrackerModule(parseImportedTrackerModule(payload)!, [], target);

    expect(imported.injection.transformPreset).toBe('mine');
    expect(target.mine).toEqual(edited());
    expect((imported as any).transformPresetDefinition).toBeUndefined();
  });

  test('an edited built-in is embedded and a clash is stored under a new key, leaving the existing preset alone', () => {
    const source = { ...shipped(), minimal: edited() };
    const exported = buildExportedTrackerModule(moduleSelecting('minimal'), source);
    expect(exported.transformPresetDefinition).toEqual(edited());

    const target = shipped();
    const imported = createImportedTrackerModule(JSON.parse(JSON.stringify(exported)), [], target);

    expect(target.minimal).toEqual(shipped().minimal);
    expect(target['minimal-2']).toEqual(edited());
    expect(imported.injection.transformPreset).toBe('minimal-2');
  });

  test('importing the same custom preset twice does not duplicate it', () => {
    const payload = JSON.stringify(buildExportedTrackerModule(moduleSelecting('mine'), { ...shipped(), mine: edited() }));
    const target = shipped();

    createImportedTrackerModule(parseImportedTrackerModule(payload)!, [], target);
    const second = createImportedTrackerModule(parseImportedTrackerModule(payload)!, [], target);

    expect(Object.keys(target).filter((key) => key.startsWith('mine'))).toEqual(['mine']);
    expect(second.injection.transformPreset).toBe('mine');
  });

  test('an old export with a per-Module list merges only the selected preset and drops the list', () => {
    const old: any = { name: 'Old', injection: { transformPreset: 'mine', transformPresets: { ...shipped(), mine: edited(), unused: edited() } } };
    const target = shipped();

    const imported = createImportedTrackerModule(old, [], target);

    expect(target.mine).toEqual(edited());
    expect(target.unused).toBeUndefined();
    expect((imported.injection as any).transformPresets).toBeUndefined();
    expect(imported.injection.transformPreset).toBe('mine');
  });
});

describe('after-generation script import', () => {
  const script = '/sd quiet=true {{var::data.imagePrompt}}';

  test('an imported enabled script arrives disabled with identical text', () => {
    const module = createImportedTrackerModule({ name: 'S', postGenerationScript: { script, enabled: true } }, []);
    expect(module.postGenerationScript).toEqual({ script, enabled: false });
  });

  test('an import without a script, or with a malformed one, has none', () => {
    expect(createImportedTrackerModule({ name: 'S' }, []).postGenerationScript).toBeUndefined();
    const malformed: any = { name: 'S', postGenerationScript: { enabled: true } };
    expect(createImportedTrackerModule(malformed, []).postGenerationScript).toBeUndefined();
  });

  test('export then import keeps the text', () => {
    const source = createDefaultTrackerModule({ id: 'm', name: 'M' });
    source.postGenerationScript = { script, enabled: true };
    const payload = JSON.stringify({ version: 1, module: buildExportedTrackerModule(source, {}) });
    const imported = createImportedTrackerModule(parseImportedTrackerModule(payload)!, []);
    expect(imported.postGenerationScript?.script).toBe(script);
  });
});

describe('system prompt library export and import', () => {
  const libraryModule = (key: string) => {
    const module = createDefaultTrackerModule({ id: 'm', name: 'M' });
    module.systemPrompt = { mode: 'library', promptKey: key, savedName: '', content: '' };
    return module;
  };
  const roundTrip = (module = libraryModule('scene'), source: Record<string, SystemPromptEntry> = { scene: { name: 'Scene', content: 'extract' } }) =>
    parseImportedTrackerModule(JSON.stringify({ version: 1, module: buildExportedTrackerModule(module, {}, source) }))!;

  test('export embeds the entry name and current text and never the local key', () => {
    const exported = buildExportedTrackerModule(libraryModule('scene'), {}, { scene: { name: 'Scene', content: 'current text' } });

    expect(exported.systemPromptDefinition).toEqual({ name: 'Scene', content: 'current text' });
    expect(exported.systemPrompt?.promptKey).toBe('');
  });

  test('a non-library source or an unresolved key exports no entry', () => {
    const profile = createDefaultTrackerModule({ id: 'p', name: 'P' });

    expect(buildExportedTrackerModule(profile, {}, { scene: { name: 'Scene', content: 'x' } }).systemPromptDefinition).toBeUndefined();
    expect(buildExportedTrackerModule(libraryModule('gone'), {}, {}).systemPromptDefinition).toBeUndefined();
  });

  test('identical name and text is reused instead of duplicated', () => {
    const library: Record<string, SystemPromptEntry> = { local: { name: 'Scene', content: 'extract' } };
    const module = createImportedTrackerModule(roundTrip(), [], {}, library);

    expect(module.systemPrompt.promptKey).toBe('local');
    expect(Object.keys(library)).toEqual(['local']);
  });

  test('a name clash with different text becomes a new suffixed entry', () => {
    const library: Record<string, SystemPromptEntry> = { scene: { name: 'Scene', content: 'my own edit' } };
    const module = createImportedTrackerModule(roundTrip(), [], {}, library);

    expect(module.systemPrompt.promptKey).toBe('scene-2');
    expect(library['scene-2']).toEqual({ name: 'Scene (2)', content: 'extract' });
    expect(library.scene.content).toBe('my own edit');
  });

  test('the same text under another name is a new entry, never silently coupled', () => {
    const library: Record<string, SystemPromptEntry> = { other: { name: 'Other', content: 'extract' } };
    const module = createImportedTrackerModule(roundTrip(), [], {}, library);

    expect(module.systemPrompt.promptKey).toBe('scene');
    expect(Object.keys(library).sort()).toEqual(['other', 'scene']);
  });

  test('a foreign key without a definition is never trusted and creates no entry', () => {
    const library: Record<string, SystemPromptEntry> = { foreign: { name: 'Local', content: 'x' } };
    const module = createImportedTrackerModule({ name: 'F', systemPrompt: { mode: 'library', promptKey: 'foreign' } }, [], {}, library);

    expect(module.systemPrompt).toEqual({ mode: 'library', promptKey: '', savedName: '', content: '' });
    expect(Object.keys(library)).toEqual(['foreign']);
  });

  test('the legacy saved format imports its text, or falls back to the local host preset when it has none', () => {
    const withText: Record<string, SystemPromptEntry> = {};
    const a = createImportedTrackerModule({ name: 'A', systemPrompt: { mode: 'saved', savedName: 'Old', content: 'legacy text' } }, [], {}, withText);
    expect(withText[a.systemPrompt.promptKey]).toEqual({ name: 'Old', content: 'legacy text' });

    const withoutText: Record<string, SystemPromptEntry> = {};
    const read = (name: string) => (name === 'Old' ? 'host text' : undefined);
    const b = createImportedTrackerModule({ name: 'B', systemPrompt: { mode: 'saved', savedName: 'Old', content: '' } }, [], {}, withoutText, read);
    expect(withoutText[b.systemPrompt.promptKey]).toEqual({ name: 'Old', content: 'host text' });

    const neither: Record<string, SystemPromptEntry> = {};
    const c = createImportedTrackerModule({ name: 'C', systemPrompt: { mode: 'saved', savedName: 'Old', content: '' } }, [], {}, neither);
    expect(c.systemPrompt.promptKey).toBe('');
    expect(neither).toEqual({});
  });

  test('an import without a system prompt block keeps the default source instead of an unusable library one', () => {
    const module = createImportedTrackerModule({ name: 'Bare' }, [], {}, {});

    expect(module.systemPrompt.mode).toBe('profile');
  });

  test('an embedded definition with no text creates no entry', () => {
    const library: Record<string, SystemPromptEntry> = {};
    const module = createImportedTrackerModule({ name: 'E', systemPrompt: { mode: 'library' }, systemPromptDefinition: { name: 'Empty', content: '  ' } }, [], {}, library);

    expect(library).toEqual({});
    expect(module.systemPrompt.promptKey).toBe('');
  });

  test('a legacy saved export with text but no name takes the Module name', () => {
    const library: Record<string, SystemPromptEntry> = {};
    createImportedTrackerModule({ name: 'Named', systemPrompt: { mode: 'saved', savedName: '', content: 'text' } }, [], {}, library);

    expect(library).toEqual({ named: { name: 'Named', content: 'text' } });
  });

  test('profile and selected sources survive and no inert or definition fields leak into the stored Module', () => {
    const library: Record<string, SystemPromptEntry> = {};
    const selected = createImportedTrackerModule({ name: 'S', systemPrompt: { mode: 'selected' } }, [], {}, library);
    expect(selected.systemPrompt).toEqual({ mode: 'selected', promptKey: '', savedName: '', content: '' });

    const withDefinition = createImportedTrackerModule(roundTrip(), [], {}, library);
    expect(withDefinition).not.toHaveProperty('systemPromptDefinition');
    expect(withDefinition.systemPrompt.savedName).toBe('');
    expect(withDefinition.systemPrompt.content).toBe('');
  });
});
