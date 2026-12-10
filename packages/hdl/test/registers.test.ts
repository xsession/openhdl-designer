import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { demoSoc, type MemoryMap } from '@openhdl/model';
import { flattenRegisters, generateRegisterBank, registerBuses } from '@openhdl/hdl';

const map = (): MemoryMap => demoSoc().modules.find(m => m.name === 'timer')!.memoryMaps![0];
const suite = process.env.OSS_CAD_SUITE_ROOT;
const tool = (name: string) => (suite && existsSync(path.join(suite, 'bin', name)) ? path.join(suite, 'bin', name) : name);
const have = (name: string) => { try { execFileSync(tool(name), ['-V'], { stdio: 'ignore' }); return true; } catch { return false; } };

describe('register bank', () => {
  it('lays registers out at their offsets', () => {
    expect(flattenRegisters(map()).map(r => [r.name, r.address])).toEqual([['CTRL', 0], ['PERIOD', 4], ['COUNT', 8], ['STATUS', 12]]);
  });
  it('has a front end for every bus', () => {
    for (const bus of registerBuses) expect(generateRegisterBank(map(), { bus, moduleName: `regs_${bus}` })).toContain(`module regs_${bus}`);
    expect(generateRegisterBank(map(), { bus: 'axi4lite' })).toContain('awvalid');
    expect(generateRegisterBank(map(), { bus: 'wishbone' })).toContain('ack');
  });

  it.skipIf(!have('iverilog'))('reads, writes and keeps sticky bits in simulation (APB)', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ohdl-regs-'));
    try {
      writeFileSync(path.join(dir, 'regs.sv'), generateRegisterBank(map(), { moduleName: 'dut_regs' }));
      writeFileSync(path.join(dir, 'tb.sv'), `\`timescale 1ns/1ps
module tb;
  logic clk = 0, rst_n = 0; always #5 clk = ~clk;
  logic [3:0] paddr = 0; logic psel = 0, penable = 0, pwrite = 0; logic [31:0] pwdata = 0, prdata; logic pready, pslverr;
  logic [15:0] period, count = 16'h1234; logic enable, irq_en, tick, tick_set = 0;
  dut_regs dut(.clk, .rst_n, .paddr, .psel, .penable, .pwrite, .pwdata, .prdata, .pready, .pslverr,
    .CTRL_wr_o(), .CTRL_rd_o(), .CTRL_irq_en_o(irq_en), .CTRL_enable_o(enable), .PERIOD_wr_o(), .PERIOD_rd_o(), .PERIOD_value_o(period),
    .COUNT_wr_o(), .COUNT_rd_o(), .COUNT_value_i(count), .STATUS_wr_o(), .STATUS_rd_o(), .STATUS_tick_o(tick), .STATUS_tick_set_i(tick_set));
  int errors = 0;
  task automatic write(input [3:0] a, input [31:0] d);
    @(posedge clk); paddr <= a; pwdata <= d; pwrite <= 1; psel <= 1; penable <= 0;
    @(posedge clk); penable <= 1; @(posedge clk); psel <= 0; penable <= 0; pwrite <= 0;
  endtask
  task automatic check(input [3:0] a, input [31:0] want);
    @(posedge clk); paddr <= a; pwrite <= 0; psel <= 1; penable <= 0;
    @(posedge clk); penable <= 1; @(negedge clk);
    if (prdata !== want) begin errors++; $display("MISMATCH at %0h: %h, expected %h", a, prdata, want); end
    @(posedge clk); psel <= 0; penable <= 0;
  endtask
  initial begin
    repeat (3) @(posedge clk); rst_n = 1;
    check(4'h4, 32'h9);                 // reset value of PERIOD
    write(4'h4, 32'hdead_beef); check(4'h4, 32'h0000_beef);   // only the 16-bit field is stored
    if (period !== 16'hbeef) begin errors++; $display("MISMATCH period %h", period); end
    write(4'h0, 32'h3); check(4'h0, 32'h3);
    if (!(enable && irq_en)) begin errors++; $display("MISMATCH ctrl"); end
    check(4'h8, 32'h1234);              // read-only: the hardware value
    write(4'h8, 32'hffff); check(4'h8, 32'h1234);
    @(posedge clk); tick_set <= 1; @(posedge clk); tick_set <= 0;
    check(4'hc, 32'h1);                 // sticky until cleared
    write(4'hc, 32'h1); check(4'hc, 32'h0);
    if (errors == 0) $display("PASS"); else $display("FAIL"); $finish;
  end
endmodule
`);
      execFileSync(tool('iverilog'), ['-g2012', '-o', 'sim.vvp', 'regs.sv', 'tb.sv'], { cwd: dir, stdio: 'pipe' });
      const out = execFileSync(tool('vvp'), ['-n', 'sim.vvp'], { cwd: dir, encoding: 'utf8' });
      expect(out).toContain('PASS');
      expect(out).not.toContain('MISMATCH');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
