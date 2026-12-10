import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { demoSoc } from '@openhdl/model';
import { parseVcd } from '@openhdl/wave';
import { forceDebug, loaderArguments, startDebug, stepDebug, stopDebug, waveDebug, type DebugState } from '../src/debug';

const suite = process.env.OSS_CAD_SUITE_ROOT;
const tool = (name: string) => (suite && existsSync(path.join(suite, 'bin', name)) ? path.join(suite, 'bin', name) : name);
const have = (name: string, flag = '-V') => { try { execFileSync(tool(name), [flag], { stdio: 'ignore' }); return true; } catch { return false; } };
const work = mkdtempSync(path.join(tmpdir(), 'ohdl-debug-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const leds = (s: DebugState) => Array.from({ length: 8 }, (_, i) => s.pins.find(p => p.name === `led[${7 - i}]`)!.value).join('');

describe('debug sessions', () => {
  it('builds the loader command from the hardware settings', () => {
    const project = demoSoc();
    project.debug = { hardware: { cable: 'ft2232' } };
    expect(loaderArguments(project, 'design.bin')).toEqual(['-c', 'ft2232', 'design.bin']);
    project.debug = { hardware: { cable: 'ft2232', board: 'ice40_generic', flash: true } };
    expect(loaderArguments(project, 'design.bin')).toEqual(['-b', 'ice40_generic', '-f', 'design.bin']);
  });
  it('refuses the device without a cable or a board, before any build', async () => {
    const state = await startDebug(demoSoc(), work, 'hardware');
    expect(state.alive).toBe(false);
    expect(state.stages).toEqual([]);
    expect(state.notes.join(' ')).toContain('cable');
  });

  const run = async (model: 'image' | 'rtl') => {
    const project = demoSoc();
    project.debug = { emulatorModel: model };
    let state = await startDebug(project, work, 'emulator');
    expect(state.stages.filter(s => !s.ok).map(s => `${s.stage}: ${s.output.slice(-300)}`)).toEqual([]);
    expect(state.alive).toBe(true);
    expect(state.model).toBe(model);
    expect(state.pins.map(p => p.name)).toEqual(['clk', 'rst_n', ...Array.from({ length: 8 }, (_, i) => `led[${i}]`), 'irq', 'boot_done']);
    state = await stepDebug(state.id, 200_000);
    const counted = leds(state);
    expect(counted).toMatch(/^[01]{8}$/);
    expect(counted).not.toBe('00000000');
    state = await forceDebug(state.id, 'rst_n', '0');
    state = await stepDebug(state.id, 50_000);
    expect(leds(state)).toBe('00000000');
    expect(state.pins.find(p => p.name === 'rst_n')).toMatchObject({ value: '0', forced: true });
    state = await forceDebug(state.id, 'rst_n', 'release');
    state = await stepDebug(state.id, 200_000);
    expect(leds(state)).not.toBe('00000000');
    const wave = parseVcd((await waveDebug(state.id)).vcd);
    expect(wave.endTime).toBeGreaterThan(0);
    expect(wave.signals.some(s => /led/.test(s.name))).toBe(true);
    expect((await stopDebug(state.id)).ok).toBe(true);
    await expect(stepDebug(state.id, 1)).rejects.toThrow(/No such debug session/);
    return counted;
  };
  it.skipIf(!have('iverilog'))('runs the generated HDL on the emulator', async () => { await run('rtl'); }, 60_000);
  it.skipIf(!have('iverilog') || !have('nextpnr-ice40', '--version') || !have('yosys'))('runs the built image on the emulator, like the HDL', async () => {
    expect(await run('image')).toBe(await run('rtl'));
  }, 180_000);
});
