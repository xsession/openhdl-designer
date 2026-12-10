import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { demoSoc, checkConstraints, physicalPorts, probeLayout, synthesisTop } from '@openhdl/model';
import { generateProject } from '@openhdl/hdl';

const suite = process.env.OSS_CAD_SUITE_ROOT;
const tool = (name: string) => (suite && existsSync(path.join(suite, 'bin', name)) ? path.join(suite, 'bin', name) : name);
const have = (name: string) => { try { execFileSync(tool(name), ['-V'], { stdio: 'ignore' }); return true; } catch { return false; } };
const withProbe = () => { const p = demoSoc(); p.debug = { probe: { enabled: true, baud: 1_000_000 } }; return p; };

describe('debug probe', () => {
  it('is only generated when it is switched on', () => {
    expect(Object.keys(generateProject(demoSoc())).some(f => f.startsWith('debug/'))).toBe(false);
    expect(synthesisTop(demoSoc())).toBe('demo_soc');
    const project = withProbe();
    expect(generateProject(project)['debug/demo_soc_dbg.sv']).toContain('module demo_soc_dbg');
    expect(synthesisTop(project)).toBe('demo_soc_dbg');
    expect(physicalPorts(project).map(p => p.name)).toContain('dbg_rx');
  });
  it('lays the snapshot out as forceable inputs, then outputs', () => {
    const layout = probeLayout(withProbe());
    expect(layout.clock).toEqual({ port: 'clk', hz: 12_000_000 });
    expect(layout.forceable.map(b => b.name)).toEqual(['rst_n']);
    expect(layout.observed.map(b => b.name)).toEqual(['rst_n', ...Array.from({ length: 8 }, (_, i) => `led[${i}]`), 'irq', 'boot_done']);
    expect(layout.snapshotBytes).toBe(2);
  });
  it('asks for pins of the serial lines', () => {
    expect(checkConstraints(withProbe()).filter(d => d.code === 'PROBE_PIN').length).toBe(2);
  });

  it.skipIf(!have('iverilog'))('answers the host over the serial line in simulation', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ohdl-probe-'));
    try {
      const files = generateProject(withProbe());
      const sources = Object.keys(files).filter(f => /\.sv$/.test(f) && !f.startsWith('tb/'));
      for (const f of sources) writeFileSync(path.join(dir, f.replace(/\//g, '_')), files[f]);
      writeFileSync(path.join(dir, 'tb.sv'), `\`timescale 1ns/1ps
module tb;
  localparam real BIT = 1000.0;          // 1 Mbaud
  logic clk = 0; always #41.666 clk = ~clk;
  logic rst_n = 1, rx = 1; wire tx; wire [7:0] led; wire irq, boot_done;
  demo_soc_dbg dut(.clk, .rst_n, .led, .irq, .boot_done, .dbg_rx(rx), .dbg_tx(tx));
  task automatic send(input [7:0] b);
    rx = 0; #BIT; for (int i = 0; i < 8; i++) begin rx = b[i]; #BIT; end rx = 1; #BIT;
  endtask
  task automatic recv(output [7:0] b);
    @(negedge tx); #(BIT * 1.5); for (int i = 0; i < 8; i++) begin b[i] = tx; #BIT; end
  endtask
  logic [7:0] a, b, c, d; logic [7:0] held;
  initial begin
    #20000;
    fork send("I"); begin recv(a); recv(b); recv(c); recv(d); end join
    $display("ID %h %0d %0d", a, {c, b}, d);
    #300000;
    fork send("R"); begin recv(a); recv(b); recv(c); end join
    $display("SNAP %h rst=%b led_low=%b", a, b[0], b[7:1]);
    if (b[0] !== 1'b1 || b[7:1] !== led[6:0]) $display("MISMATCH snapshot %b %b", b, led);
    // hold the design in reset through the probe: the counter must clear and stay
    fork begin send("S"); send(8'd0); send(8'd0); end recv(a); join
    $display("ACK %h", a);
    #200000; held = led;
    #400000;
    fork send("R"); begin recv(a); recv(b); recv(c); end join
    $display("FORCED rst=%b led=%h", b[0], led);
    if (b[0] !== 1'b0 || led !== held) $display("MISMATCH forced reset");
    fork begin send("S"); send(8'd0); send(8'd2); end recv(a); join
    #600000;
    if (led === held) $display("MISMATCH release");
    $display("DONE"); $finish;
  end
  initial begin #30000000; $display("TIMEOUT"); $finish; end
endmodule
`);
      execFileSync(tool('iverilog'), ['-g2012', '-s', 'tb', '-o', 'sim.vvp', ...sources.map(f => f.replace(/\//g, '_')), 'tb.sv'], { cwd: dir, stdio: 'pipe' });
      const out = execFileSync(tool('vvp'), ['-n', 'sim.vvp'], { cwd: dir, encoding: 'utf8' });
      expect(out).toContain('ID a6 11 1');
      expect(out).toContain('SNAP a5');
      expect(out).toContain('ACK 06');
      expect(out).toContain('DONE');
      expect(out).not.toContain('MISMATCH');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
