import { describe, expect, it } from 'vitest';
import { demoSoc, checkIntegrity } from '@openhdl/model';
import { analyzeProject, generateProject, parseModule } from '@openhdl/hdl';

describe('demo project', () => {
  it('has no integrity problems', () => {
    const problems = [...checkIntegrity(demoSoc()), ...analyzeProject(demoSoc())].filter(d => d.severity !== 'info');
    expect(problems.map(d => d.message)).toEqual([]);
  });
  it('generates HDL, register bank, header, register page and constraints', () => {
    const files = generateProject(demoSoc());
    expect(files['regs/timer_csr_regs.sv']).toContain('module timer_csr_regs');
    expect(files['include/timer_regs.h']).toContain('#define TIMER_CSR_PERIOD_OFFSET 0x0004u');
    expect(files['doc/timer_registers.md']).toContain('PERIOD');
    expect(files['constraints/demo-soc.pcf']).toContain('set_io clk J3');
  });
  it('expands bus interconnections into nets of the top module', () => {
    const top = generateProject(demoSoc())['demo_soc.sv'];
    expect(top).toContain('.paddr(u_boot_apb_m_paddr)');
    expect(top).toMatch(/u_timer \([\s\S]*\.paddr\(u_boot_apb_m_paddr\)/);
  });
});

describe('comments in headers and connections', () => {
  it('are not read as Verilog ports', () => {
    const { module } = parseModule(`module top #(
  parameter N = 4, // width, in bits
  parameter NAME = "a//b"
)(
  // public, interface
  input wire clk, // clock input, 50 MHz
  output wire [N-1:0] q,// scrolls, visibly
  /* spare, pins */
\`ifdef WITH_IO
  inout wire io //last
\`endif
);
  sub u_sub (.clk(clk), // the clock, again
    .q(q));
endmodule`, 'top.v');
    expect(module.ports.map(p => [p.name, p.direction])).toEqual([['clk', 'input'], ['q', 'output'], ['io', 'inout']]);
    expect(module.generics!.map(g => [g.name, g.defaultValue])).toEqual([['N', '4'], ['NAME', '"a//b"']]);
    expect(module.instances[0].connections).toEqual({ clk: 'clk', q: 'q' });
  });
  it('are not read as VHDL ports', () => {
    const { module } = parseModule(`entity e is
  generic (n : integer := 4); -- width; bits
  port (
    clk : in bit; -- clock; 50 MHz, a : in
    -- spare : in bit;
    q : out bit_vector(3 downto 0) -- result
  );
end entity;
architecture rtl of e is begin end architecture;`, 'e.vhd');
    expect(module.ports.map(p => [p.name, p.direction])).toEqual([['clk', 'input'], ['q', 'output']]);
  });
});
