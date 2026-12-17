import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyProject, generatedFilesFolder } from '../src/index';

describe('the Output directory setting', () => {
  it('names a folder inside the project', () => {
    const project = emptyProject('blinky');
    expect(generatedFilesFolder(project)).toBe('blinky/generated');
    expect(generatedFilesFolder({ ...project, settings: { outputDirectory: 'rtl/out' } })).toBe('blinky/rtl/out');
    expect(generatedFilesFolder({ ...project, settings: { outputDirectory: '' } })).toBe('blinky/generated');
    expect(generatedFilesFolder({ ...project, settings: { outputDirectory: '/etc/../../x' } })).toBe('blinky/etc/x');
  });

  it('is what Write generated files sends to the service', () => {
    const app = readFileSync(path.resolve(__dirname, '../../../apps/web/src/components/OpenHdlDesignerApp.tsx'), 'utf8');
    expect(app).toMatch(/"\/export",\s*\{\s*method:\s*"POST",\s*body:\s*JSON\.stringify\(\{\s*project,\s*directory:\s*generatedFilesFolder\(project\)\s*\}\)/);
  });
});
