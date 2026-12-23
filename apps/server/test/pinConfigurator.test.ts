import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pinConfigurator } from '../src/pinConfigurator';

describe('the FPGA pins page of pin_configurator', () => {
  it('is found in the folder that is set, as the program or as its web folder', async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'pins-'));
    try {
      expect(await pinConfigurator(folder)).toEqual({ looked: [folder] });
      await fs.mkdir(path.join(folder, 'web'));
      await fs.writeFile(path.join(folder, 'web', 'fpga-pins.html'), '<!DOCTYPE html>');
      expect((await pinConfigurator(folder)).web).toBe(path.join(folder, 'web'));
      expect((await pinConfigurator(path.join(folder, 'web'))).web).toBe(path.join(folder, 'web'));
    } finally { await fs.rm(folder, { recursive: true }); }
  });
  it('is looked for beside this program without a setting', async () => {
    expect((await pinConfigurator('')).looked[0]).toBe(path.resolve(__dirname, '../../../../pin_configurator'));
  });
});
