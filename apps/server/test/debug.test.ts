import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { demoSoc, guessSpiPins, migrateProject } from '@openhdl/model';
import { parseVcd } from '@openhdl/wave';
import { forceDebug, loaderArguments, spiDebug, startDebug, stepDebug, stopDebug, waveDebug, type DebugState } from '../src/debug';
import { devicePins, listDevices } from '../src/devices';
import { series7 } from '../src/flows';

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

  const run = async (model: 'image' | 'netlist' | 'rtl') => {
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
  it.skipIf(!have('iverilog') || !have('yosys'))('runs the synthesised netlist on the emulator, like the HDL', async () => {
    expect(await run('netlist')).toBe(await run('rtl'));
  }, 180_000);

  // the ECP5 reader comes from the fpga_emulator checkout: FPGA_EMULATOR_HOME names its FPGA-Emulation-Pilot folder
  it.skipIf(!process.env.FPGA_EMULATOR_HOME || !have('iverilog') || !have('nextpnr-ecp5', '--version') || !have('ecppack', '--help'))('runs a built ECP5 image on the emulator, like the HDL', async () => {
    const ecp5 = async (model: 'image' | 'rtl') => {
      const project = demoSoc();
      project.constraints = { ...project.constraints!, device: { family: 'ECP5', part: 'LFE5U-25F', package: 'CABGA256' }, pins: [{ port: 'rst_n', pull: 'up' }] };   // no locations: nextpnr places the pads
      project.debug = { emulatorModel: model };
      let state = await startDebug(project, work, 'emulator');
      expect(state.stages.filter(s => !s.ok).map(s => `${s.stage}: ${s.output.slice(-600)}`)).toEqual([]);
      expect(state.notes.filter(n => /not available/.test(n))).toEqual([]);
      expect(state.model).toBe(model);
      state = await stepDebug(state.id, 200_000);
      const counted = leds(state);
      await stopDebug(state.id);
      return counted;
    };
    const image = await ecp5('image');
    expect(image).not.toBe('00000000');
    expect(image).toBe(await ecp5('rtl'));
  }, 300_000);

  const bridge = () => migrateProject(JSON.parse(readFileSync(path.resolve(__dirname, '../../../examples/spartan6-spi-bridge/project.ohdl.json'), 'utf8')));
  const seven = (family: string) => {                       // the same bridge on the XC7A100T, or on the XC7S50 with pads of its own
    const project = migrateProject(JSON.parse(readFileSync(path.resolve(__dirname, '../../../examples/artix7-spi-bridge/project.ohdl.json'), 'utf8')));
    if (family === 'Spartan-7') {
      project.constraints!.device = { family, part: 'xc7s50', package: 'CSGA324' };
      const pads = ['R2', 'A13', 'A14', 'A15', 'A16', 'A17', 'B13', 'B14', 'B15', 'B16', 'B17', 'B18', 'C13', 'C17', 'D12', 'D16', 'D17', 'E12', 'E13'];
      project.constraints!.pins.forEach((pin, i) => { pin.location = pads[i]; });
    }
    return project;
  };
  it('knows the Spartan-6 devices and their package pins', async () => {
    const family = (await listDevices()).find(f => f.family === 'Spartan-6')!;
    expect(family.parts.find(p => p.part === 'xc6slx9')!.packages).toContain('TQG144');
    const pins = await devicePins('Spartan-6', 'xc6slx9', 'TQG144');
    expect(pins).toHaveLength(102);
    expect(pins[0]).toMatchObject({ name: 'P1', bank: '3', function: 'IOB_W62_0' });
    const used = bridge().constraints!.pins.map(p => p.location);
    expect(used.every(location => pins.some(pin => pin.name === location))).toBe(true);
    await expect(devicePins('Spartan-6', 'xc6slx9', 'BGA1')).rejects.toThrow(/no package/);
  });
  it('knows the Artix-7 and Spartan-7 devices, their banks and clock pads', async () => {
    const families = await listDevices();
    expect(families.find(f => f.family === 'Artix-7')!.parts.find(p => p.part === 'xc7a100t')!.packages).toContain('FGG484');
    expect(families.find(f => f.family === 'Spartan-7')!.parts.find(p => p.part === 'xc7s50')!.packages).toContain('CSGA324');
    const artix = await devicePins('Artix-7', 'xc7a100t', 'FGG484'), spartan = await devicePins('Spartan-7', 'xc7s50', 'CSGA324');
    expect([artix.length, spartan.length]).toEqual([285, 210]);
    expect(artix.find(p => p.name === 'R4')).toEqual({ name: 'R4', bank: '34', function: 'IO_L13P_T2_MRCC_34', kind: 'clock' });
    expect(spartan.find(p => p.name === 'E18')).toMatchObject({ bank: '15', kind: 'io' });
    await expect(devicePins('Spartan-7', 'xc7s50', 'FGG484')).rejects.toThrow(/no package/);
  });
  it('says what a 7-series image needs', () => {
    const project = seven('Artix-7'), saved = process.env.OPENXC7;
    delete process.env.OPENXC7;
    expect(series7(project)).toMatch(/OPENXC7/);
    if (saved !== undefined) process.env.OPENXC7 = saved;
  });
  it.skipIf(!process.env.OPENXC7 || !process.env.XRAY_DB || !process.env.FPGA_EMULATOR_HOME || !have('iverilog') || !have('yosys'))
    .each(['Artix-7', 'Spartan-7'])('builds an %s image, reads it back and talks SPI to it', async family => {
    const project = seven(family);
    let state = await startDebug(project, work, 'emulator');
    expect(state.stages.filter(s => !s.ok).map(s => `${s.stage}: ${s.output.slice(-600)}`)).toEqual([]);
    expect(state.model, state.notes.join(' ')).toBe('image');
    expect(state.bitstream).toMatch(/design\.bit$/);
    state = await stepDebug(state.id, 2_000);
    state = await forceDebug(state.id, 'rst_n', '0'); state = await stepDebug(state.id, 500);
    state = await forceDebug(state.id, 'rst_n', '1'); state = await stepDebug(state.id, 500);
    const spi = { ...guessSpiPins(project)!, mode: 0, bits: 16, halfNs: 500 };
    const frame = async (word: number) => { const got = await spiDebug(state.id, { ...spi, word }); state = got.state; return got.received; };
    expect(await frame(0x0000)).toBe(0xA6A6);
    await frame(0x8200 | 0x3C);
    expect(leds(state)).toBe('00111100');
    expect(await frame(0x0200)).toBe(0xA63C);
    await stopDebug(state.id);
  }, 900_000);
  it('finds the SPI pins of a design by their names', () => {
    expect(guessSpiPins(bridge())).toEqual({ sclk: 'spi_sclk', mosi: 'spi_mosi', miso: 'spi_miso', cs: 'spi_cs_n' });
    expect(guessSpiPins(demoSoc())).toBeUndefined();
  });
  it.skipIf(!have('iverilog') || !have('yosys'))('plays an SPI master on a Spartan-6 netlist', async () => {
    const project = bridge();
    let state = await startDebug(project, work, 'emulator');
    expect(state.stages.filter(s => !s.ok).map(s => `${s.stage}: ${s.output.slice(-300)}`)).toEqual([]);
    expect(state.model).toBe('netlist');
    expect(state.notes.join(' ')).toMatch(/FDRE/);
    const spi = { ...guessSpiPins(project)!, mode: 0, bits: 16, halfNs: 500 };
    const frame = async (word: number) => { const got = await spiDebug(state.id, { ...spi, word }); state = got.state; return got.received; };
    expect(await frame(0x0000)).toBe(0xA6A6);               // ID
    expect(await frame(0x0100)).toBe(0xA610);               // VERSION
    await frame(0x8200 | 0x3C);                             // LED = 0x3C
    expect(leds(state)).toBe('00111100');
    expect(await frame(0x0200)).toBe(0xA63C);
    state = await forceDebug(state.id, 'btn[1]', '1');
    state = await stepDebug(state.id, 2_000);
    expect(state.pins.find(p => p.name === 'irq')!.value).toBe('1');
    expect(await frame(0x0300)).toBe(0xA602);
    state = await stepDebug(state.id, 2_000);
    expect(state.pins.find(p => p.name === 'irq')!.value).toBe('0');
    await stopDebug(state.id);
  }, 180_000);
});
