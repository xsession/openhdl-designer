import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { demoSoc } from '@openhdl/model';
import { importHDLProject } from '@openhdl/hdl';
import { clockCrossings } from '../src/crossings';

const suite = process.env.OSS_CAD_SUITE_ROOT;
const have = (name: string) => { const file = suite && path.join(suite, 'bin', name); try { execFileSync(file && existsSync(file) ? file : name, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const work = mkdtempSync(path.join(tmpdir(), 'ohdl-cdc-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const check = async (name: string, ports: string, body: string) => {
  const { project } = importHDLProject([{ path: `${name}.sv`, content: `module ${name}(${ports});\n${body}\nendmodule\n` }], { top: name } as never) as never as { project: Parameters<typeof clockCrossings>[0] };
  const report = await clockCrossings(project, work);
  expect(report.error).toBeUndefined();
  return { ...report, by: Object.fromEntries(report.crossings!.map(c => [c.to, c.status])) };
};
const A = 'input wire clk_a, input wire clk_b';

describe.skipIf(!have('yosys'))('clock crossings', () => {
  it('tells what protects each crossing', async () => {
    const r = await check('many', `${A}, input wire [3:0] d, input wire en, input wire rx, output wire o, output reg [3:0] bare, output reg [3:0] kept, output reg mixed, output reg [7:0] rd, output wire [3:0] g, output reg last`, `
      reg [3:0] a; reg t; always @(posedge clk_a) begin a <= d; if (en) t <= ~t; end
      reg s1, s2; always @(posedge clk_b) begin s1 <= t; s2 <= s1; end
      assign o = s2;
      always @(posedge clk_b) bare <= a;
      always @(posedge clk_b) if (s2) kept <= a;
      always @(posedge clk_b) mixed <= t & a[0];
      reg [3:0] g1, g2; always @(posedge clk_b) begin g1 <= a; g2 <= g1; end
      assign g = g2;
      reg [7:0] mem [0:15]; always @(posedge clk_a) if (en) mem[a] <= {d, d};
      always @(posedge clk_b) rd <= mem[g2];
      reg r1, r2; always @(posedge clk_b) begin r1 <= rx; r2 <= r1; last <= r2; end`);
    expect(r.by).toEqual({ s1: 'two registers', bare: 'one register', kept: 'held', mixed: 'logic', g1: 'bus', rd: 'memory' });
    expect(r.crossings!.map(c => c.level)).toEqual([...r.crossings!.map(c => c.level)].sort((a, b) => ['problem', 'check', 'ok'].indexOf(a) - ['problem', 'check', 'ok'].indexOf(b)));
    expect(r.crossings!.find(c => c.to === 'bare')).toMatchObject({ launch: 'clk_a', capture: 'clk_b', from: ['a'], bits: 4, level: 'problem' });
    expect(r.crossings!.find(c => c.to === 'bare')!.line).toBeGreaterThan(0);
    expect(r.inputs!.find(i => i.input === 'rx')).toMatchObject({ capture: 'clk_b', synchronised: true });
    expect(r.inputs!.find(i => i.input === 'd')).toMatchObject({ capture: 'clk_a', synchronised: false });
  }, 60_000);

  it('finds controls, resets and a value synchronised twice', async () => {
    const r = await check('ctl', `${A}, input wire rst_n, output reg [3:0] n, output reg [3:0] m, output wire x, output wire y`, `
      reg go, stop; always @(posedge clk_a) begin go <= ~go; stop <= go; end
      always @(posedge clk_b) if (go) n <= n + 1;
      always @(posedge clk_b or posedge stop) if (stop) m <= 0; else m <= m + 1;
      reg p1, p2, q1, q2; always @(posedge clk_b) begin p1 <= go; p2 <= p1; q1 <= go; q2 <= ~q1; end
      assign x = p2; assign y = q2;`);
    expect(r.by.n).toBe('control');
    expect(r.by.m).toBe('reset');
    expect(r.notes!.join()).toMatch(/go is synchronised 2 times into clk_b \(p1, q1\)/);
  }, 60_000);

  it('accepts a reset synchroniser and one clock on both edges', async () => {
    const r = await check('rst', 'input wire clk, input wire rst_n, output reg [3:0] n, output reg f', `
      reg r1, r2; always @(posedge clk or negedge rst_n) if (!rst_n) {r2, r1} <= 0; else {r2, r1} <= {r1, 1'b1};
      always @(posedge clk or negedge r2) if (!r2) n <= 0; else n <= n + 1;
      always @(negedge clk) f <= n[0];`);
    expect(r.crossings).toEqual([]);
    expect(r.inputs).toEqual([{ input: 'rst_n', capture: 'clk', registers: 2, synchronised: true, reset: true }]);
  }, 60_000);

  it('knows a divided clock as made from the first one', async () => {
    const r = await check('divided', 'input wire clk, input wire [3:0] d, output reg [3:0] q', `
      reg slow; reg [3:0] a; always @(posedge clk) begin slow <= ~slow; a <= d; end
      always @(posedge slow) q <= a;`);
    expect(r.clocks!.find(c => c.name === 'slow')).toMatchObject({ source: 'register', madeFrom: ['clk'] });
    expect(r.by.q).toBe('related');
  }, 60_000);

  it('reads the example project', async () => {
    const report = await clockCrossings(demoSoc(), work);
    expect(report.error).toBeUndefined();
    expect(report.clocks!.length).toBeGreaterThan(0);
  }, 60_000);
});
