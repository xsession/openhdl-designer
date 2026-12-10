import { describe, expect, it } from 'vitest';
import { formatTime, formatValue, nextEdge, parseVcd, valueAt } from '@openhdl/wave';

const vcd = `$date today $end
$timescale 1ns $end
$scope module tb $end
$var wire 1 ! clk $end
$scope module dut $end
$var reg 8 " q [7:0] $end
$upscope $end
$upscope $end
$enddefinitions $end
#0
$dumpvars
0!
bxxxxxxxx "
$end
#5
1!
b1010 "
#10
0!
#15
1!
b11111111 "
#20
`;

describe('VCD reader', () => {
  const data = parseVcd(vcd);
  const clk = data.signals.find(s => s.path === 'tb.clk')!, q = data.signals.find(s => s.path.startsWith('tb.dut.q'))!;
  it('reads scopes, signals and the end time', () => {
    expect(data.timescale).toEqual({ value: 1, unit: 'ns' });
    expect(data.endTime).toBe(20);
    expect(data.root.scopes[0].name).toBe('tb');
    expect(data.root.scopes[0].scopes[0].signals[0].width).toBe(8);
  });
  it('gives the value at a time', () => {
    expect(valueAt(clk, 7)).toBe('1');
    expect(valueAt(clk, 12)).toBe('0');
    expect(formatValue(valueAt(q, 6), 'hex')).toBe('0A');
    expect(formatValue(valueAt(q, 16), 'dec')).toBe('255');
    expect(formatValue(valueAt(q, 16), 'signed')).toBe('-1');
    expect(formatValue(valueAt(q, 0), 'hex').toLowerCase()).toContain('x');
  });
  it('steps between edges', () => {
    expect(nextEdge(clk, 5, 1)).toBe(10);
    expect(nextEdge(clk, 10, -1)).toBe(5);
    expect(nextEdge(q, 15, 1)).toBeUndefined();
  });
  it('formats times in a fitting unit', () => {
    expect(formatTime(1500, data)).toMatch(/1\.5\s*us/);
  });
});
