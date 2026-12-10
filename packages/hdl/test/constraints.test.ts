import { describe, expect, it } from 'vitest';
import { demoSoc, checkConstraints } from '@openhdl/model';
import { constraintFormats, generateConstraints, parsePinFile, type ConstraintFormat } from '@openhdl/hdl';

const located = (pins: Array<{ port: string; location?: string }>) => Object.fromEntries(pins.filter(p => p.location).map(p => [p.port, p.location]));

describe('constraints', () => {
  const project = demoSoc();
  const expected = located(project.constraints!.pins);
  it('writes every format', () => {
    for (const format of Object.keys(constraintFormats) as ConstraintFormat[]) expect(generateConstraints(project, format)).toContain(format === 'sdc' ? 'create_clock' : 'J3');
  });
  for (const format of ['qsf', 'xdc', 'pcf', 'lpf', 'ucf'] as ConstraintFormat[])
    it(`reads back the pin locations from ${format}`, () => {
      expect(located(parsePinFile(generateConstraints(project, format)).pins)).toEqual(expected);
    });
  it('keeps pull and device from a QSF file', () => {
    const read = parsePinFile(generateConstraints(project, 'qsf'));
    expect(read.pins.find(p => p.port === 'rst_n')?.pull).toBe('up');
    expect(read.device?.family).toBeTruthy();
  });
  it('reports two signals on one pin', () => {
    const clash = demoSoc();
    clash.constraints!.pins.find(p => p.port === 'led[1]')!.location = 'B5';
    expect(checkConstraints(clash).some(d => d.severity === 'error')).toBe(true);
    expect(checkConstraints(project).filter(d => d.severity === 'error')).toEqual([]);
  });
});
