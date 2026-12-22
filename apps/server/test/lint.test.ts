import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { demoSoc } from '@openhdl/model';
import { importHDLProject } from '@openhdl/hdl';
import { lint, lintMessages } from '../src/flows';

const suite = process.env.OSS_CAD_SUITE_ROOT;
const have = (name: string) => { const file = suite && path.join(suite, 'bin', name); try { execFileSync(file && existsSync(file) ? file : name, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const work = mkdtempSync(path.join(tmpdir(), 'ohdl-lint-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('lint', () => {
  it('reads the messages of both tools and leaves out their closing lines', () => {
    expect(lintMessages(`%Warning-WIDTHTRUNC: rtl/a.sv:7:12: Operator ASSIGNW expects 4 bits\n                         : ... note\n%Error: rtl/a.sv:9:1: syntax error, unexpected end\n%Error: Exiting due to 1 error(s)\nrtl/b.vhd:3:5:warning: unused\nrtl/b.vhd:4:5: missing ";"`)).toEqual([
      { severity: 'warning', code: 'WIDTHTRUNC', message: 'Operator ASSIGNW expects 4 bits', file: 'rtl/a.sv', line: 7 },
      { severity: 'error', code: 'SYNTAX', message: 'syntax error, unexpected end', file: 'rtl/a.sv', line: 9 },
      { severity: 'warning', code: 'GHDL', message: 'unused', file: 'rtl/b.vhd', line: 3 },
      { severity: 'error', code: 'GHDL', message: 'missing ";"', file: 'rtl/b.vhd', line: 4 }]);
  });
  it.skipIf(!have('verilator'))('finds a width mistake that a simulation would hide', async () => {
    const source = 'module narrow(input wire [7:0] a, output wire [3:0] y);\n  assign y = a;\nendmodule\n';
    const { project } = importHDLProject([{ path: 'narrow.sv', content: source }], { top: 'narrow' } as never) as never as { project: Parameters<typeof lint>[0] };
    const result = await lint(project, work);
    expect(result.messages.map(m => m.code)).toContain('WIDTHTRUNC');
  }, 60_000);
  it.skipIf(!have('verilator'))('the example has no errors', async () => {
    const result = await lint(demoSoc(), work);
    expect(result.messages.filter(m => m.severity === 'error')).toEqual([]);
    expect(result.notes.filter(n => /did not run/.test(n))).toEqual([]);
  }, 60_000);
});
