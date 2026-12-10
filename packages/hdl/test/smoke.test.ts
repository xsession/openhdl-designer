import { describe, expect, it } from 'vitest';
import { demoSoc, checkIntegrity } from '@openhdl/model';
import { analyzeProject, generateProject } from '@openhdl/hdl';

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
