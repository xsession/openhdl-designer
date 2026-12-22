import { describe, expect, it } from 'vitest';
import { exportVendorProject, findVendorProjects, importVendorProject, parsePinFile, partCode, readPart, readVendorProject, type VendorFile, type VendorTool } from '@openhdl/hdl';
import { tclCommands } from '../src/tcl';

const top = `\`include "sizes.vh"
module top #(parameter N = 8) (input wire clk, input wire rst_n, output wire [3:0] led);
  wire tick;
  divider #(.N(N)) u_div (.clk(clk), .rst_n(rst_n), .tick(tick));
  blink u_blink (.clk(clk), .tick(tick), .led(led));
endmodule
`;
const divider = `// Counts, then ticks.
module divider #(parameter N = 8) (input wire clk, input wire rst_n, output reg tick);
  reg [N-1:0] n;
  always @(posedge clk or negedge rst_n) if (!rst_n) {tick, n} <= 0; else {tick, n} <= n + 1'b1;
endmodule
`;
const blink = `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity blink is
  port (clk : in std_logic; tick : in std_logic; led : out std_logic_vector(3 downto 0));
end entity;

architecture rtl of blink is
  signal n : unsigned(3 downto 0) := (others => '0');
begin
  process (clk) begin
    if rising_edge(clk) then if tick = '1' then n <= n + 1; end if; end if;
  end process;
  led <= std_logic_vector(n);
end architecture;
`;
const bench = 'module top_tb;\n  reg clk = 0;\n  always #5 clk = ~clk;\nendmodule\n';
const sources: VendorFile[] = [
  { path: 'work/rtl/top.v', content: top }, { path: 'work/rtl/divider.v', content: divider }, { path: 'work/rtl/blink.vhd', content: blink },
  { path: 'work/rtl/inc/sizes.vh', content: '`define SIZE 4\n' }, { path: 'work/sim/top_tb.v', content: bench },
];
const xdc = `set_property -dict { PACKAGE_PIN W5   IOSTANDARD LVCMOS33 } [get_ports clk]; # 100 MHz
set_property PACKAGE_PIN U16 [get_ports {led[0]}]
set_property PACKAGE_PIN E19 [get_ports {led[1]}]
set_property IOSTANDARD LVCMOS33 [get_ports {led[0] led[1]}]
set_property PULLUP true [get_ports rst_n]
#set_property PACKAGE_PIN A1 [get_ports nothing]
create_clock -add -name odd -period 10.00 [get_ports clk]
create_clock -name sys_clk -period 10.000 -waveform {0 5} [get_ports clk]
set_false_path -from [get_ports rst_n]
`;
const file = (path: string, content: string): VendorFile => ({ path, content });

const projects: Record<VendorTool, { path: string; files: VendorFile[]; part: string; left?: number }> = {
  vivado: { path: 'work/viv/demo.xpr', part: 'xc7a35tcpg236-1', left: 1, files: [file('work/viv/demo.xpr', `<?xml version="1.0"?>
<Project Version="7" Path="C:/Users/x/demo.xpr"><Configuration><Option Name="Part" Val="xc7a35tcpg236-1"/></Configuration><FileSets>
<FileSet Name="sources_1" Type="DesignSrcs">
 <File Path="$PPRDIR/../rtl/top.v"><FileInfo><Attr Name="UsedIn" Val="synthesis"/></FileInfo></File>
 <File Path="$PPRDIR/../rtl/divider.v"><FileInfo><Attr Name="UsedIn" Val="synthesis"/></FileInfo></File>
 <File Path="$PPRDIR/../rtl/blink.vhd"><FileInfo><Attr Name="Library" Val="xil_defaultlib"/><Attr Name="UsedIn" Val="synthesis"/></FileInfo></File>
 <File Path="$PSRCDIR/sources_1/ip/pll/pll.xci"><FileInfo/></File>
 <Config><Option Name="TopModule" Val="top"/><Option Name="VerilogDir" Val="$PPRDIR/../rtl/inc"/><Option Name="VerilogDefine" Val="FAST=1 BOARD=basys"/></Config></FileSet>
<FileSet Name="constrs_1" Type="Constrs"><File Path="$PSRCDIR/constrs_1/new/pins.xdc"/></FileSet>
<FileSet Name="sim_1" Type="SimulationSrcs"><File Path="$PPRDIR/../sim/top_tb.v"/><Config><Option Name="TopModule" Val="top_tb"/></Config></FileSet>
</FileSets></Project>`), file('work/viv/demo.srcs/constrs_1/new/pins.xdc', xdc)] },
  ise: { path: 'work/ise/demo.xise', part: 'xc6slx9tqg144-2', files: [file('work/ise/demo.xise', `<project xmlns="http://www.xilinx.com/XMLSchema" xmlns:xil_pn="http://www.xilinx.com/XMLSchema"><files>
<file xil_pn:name="../rtl/top.v" xil_pn:type="FILE_VERILOG"><association xil_pn:name="BehavioralSimulation"/><association xil_pn:name="Implementation"/></file>
<file xil_pn:name="../rtl/divider.v" xil_pn:type="FILE_VERILOG"><association xil_pn:name="Implementation"/></file>
<file xil_pn:name="../rtl/blink.vhd" xil_pn:type="FILE_VHDL"><association xil_pn:name="Implementation"/></file>
<file xil_pn:name="../sim/top_tb.v" xil_pn:type="FILE_VERILOG"><association xil_pn:name="BehavioralSimulation"/></file>
<file xil_pn:name="pins.ucf" xil_pn:type="FILE_UCF"><association xil_pn:name="Implementation"/></file></files>
<properties><property xil_pn:name="Device" xil_pn:value="xc6slx9"/><property xil_pn:name="Device Family" xil_pn:value="Spartan6"/><property xil_pn:name="Package" xil_pn:value="tqg144"/><property xil_pn:name="Speed Grade" xil_pn:value="-2"/>
<property xil_pn:name="Implementation Top" xil_pn:value="Module|top"/><property xil_pn:name="Verilog Include Directories" xil_pn:value="../rtl/inc"/></properties></project>`),
  file('work/ise/pins.ucf', `NET "clk" LOC = W5 | IOSTANDARD = LVCMOS33;\nNET "clk" TNM_NET = sys_clk;\nTIMESPEC TS_sys_clk = PERIOD "sys_clk" 100 MHz HIGH 50%;\nNET "led<0>" LOC = "U16" | IOSTANDARD = LVCMOS33;\nNET "led<1>" LOC = "E19";\nNET "rst_n" PULLUP | CLOCK_DEDICATED_ROUTE = FALSE;\n`)] },
  quartus: { path: 'work/q/demo.qsf', part: '10AX115S2F45I1SG', left: 1, files: [file('work/q/demo.qsf', `set_global_assignment -name FAMILY "Arria 10"
set_global_assignment -name DEVICE 10AX115S2F45I1SG
set_global_assignment -name TOP_LEVEL_ENTITY top
set_global_assignment -name SEARCH_PATH ../rtl/inc
set_global_assignment -name VERILOG_FILE ../rtl/top.v
set_global_assignment -name QIP_FILE ip/divider.qip
set_global_assignment -name VHDL_FILE ../rtl/blink.vhd
set_global_assignment -name SDC_FILE demo.sdc
set_global_assignment -name IP_FILE ip/pll.ip
set_global_assignment -name OPTIMIZATION_MODE "HIGH PERFORMANCE EFFORT"
set_location_assignment PIN_W5 -to clk
set_location_assignment PIN_U16 -to led[0]
set_location_assignment PIN_E19 -to led[1]
set_instance_assignment -name IO_STANDARD "1.8 V" -to clk -entity top
set_instance_assignment -name WEAK_PULL_UP_RESISTOR ON -to rst_n
`), file('work/q/ip/divider.qip', 'set_global_assignment -library "work" -name VERILOG_FILE [file join $::quartus(qip_path) "../../rtl/divider.v"]\n'),
  file('work/q/demo.sdc', 'create_clock -name sys_clk -period "100 MHz" [get_ports {clk}]\nset_false_path -from [get_ports rst_n]\n')] },
  diamond: { path: 'work/d/demo.ldf', part: 'LFE5U-25F-6BG256C', files: [file('work/d/demo.ldf', `<?xml version="1.0"?>
<BaliProject version="3.2" title="demo" device="LFE5U-25F-6BG256C" default_implementation="impl1"><Options/>
<Implementation title="impl1" dir="impl1" synthesis="lse" default_strategy="Strategy1"><Options def_top="top"/>
<Source name="../rtl/top.v" type="Verilog" type_short="Verilog"><Options top_module="top"/></Source>
<Source name="../rtl/divider.v" type="Verilog" type_short="Verilog"><Options/></Source>
<Source name="../rtl/blink.vhd" type="VHDL" type_short="VHDL"><Options/></Source>
<Source name="../sim/top_tb.v" type="Verilog" type_short="Verilog" syn_sim="SimOnly"><Options/></Source>
<Source name="old.lpf" type="Logic Preference" type_short="LPF" excluded="TRUE"><Options/></Source>
<Source name="demo.lpf" type="Logic Preference" type_short="LPF"><Options/></Source></Implementation>
<Strategy name="Strategy1" file="demo1.sty"/></BaliProject>`), file('work/d/old.lpf', 'LOCATE COMP "clk" SITE "A1" ;\n'),
  file('work/d/demo.lpf', `BLOCK RESETPATHS ;\nLOCATE COMP "clk" SITE "W5" ; # osc\nIOBUF PORT "clk"\n  IO_TYPE=LVCMOS33 ;\nLOCATE COMP "led[0]" SITE "U16" ;\nLOCATE COMP "led[1]" SITE "E19" ;\nIOBUF PORT "rst_n" PULLMODE=UP ;\nFREQUENCY PORT "clk" 100.000000 MHz ;\n`)] },
  radiant: { path: 'work/r/demo.rdf', part: 'LIFCL-40-9BG400C', files: [file('work/r/demo.rdf', `<?xml version="1.0"?>
<RadiantProject version="4.1" title="demo" device="LIFCL-40-9BG400C" default_implementation="impl_1"><Options/>
<Implementation title="impl_1" dir="impl_1" synthesis="synplify" default_strategy="Strategy1"><Options def_top="top"/>
<Source name="../rtl/top.v" type="Verilog"><Options top_module="top"/></Source><Source name="../rtl/divider.v" type="Verilog"><Options/></Source><Source name="../rtl/blink.vhd" type="VHDL"><Options/></Source>
<Source name="demo.rvl" type="Reveal"><Options/></Source><Source name="demo.pdc" type="Physical Constraints File"><Options/></Source></Implementation></RadiantProject>`),
  file('work/r/demo.pdc', 'ldc_set_location -site {W5} [get_ports <clk>]\nldc_set_location -site {U16} [get_ports {led[0]}]\nldc_set_location -site {E19} [get_ports {led[1]}]\nldc_set_port -iobuf {IO_TYPE=LVCMOS33 PULLMODE=UP} [get_ports rst_n]\ncreate_clock -name {sys_clk} -period 10 [get_ports clk]\nldc_set_sysconfig {JTAG_PORT=DISABLE}\n')] },
};
const design = ['blink', 'divider', 'top'];
const places = (c: { pins: Array<{ port: string; location?: string }> }) => Object.fromEntries(c.pins.filter(p => p.location).map(p => [p.port, p.location]));

describe('vendor projects', () => {
  for (const [tool, { path, files, part, left }] of Object.entries(projects) as Array<[VendorTool, typeof projects[VendorTool]]>) {
    const all = [...sources, ...files];
    it(`reads a project of ${tool}`, () => {
      expect(findVendorProjects(all)).toEqual([{ path, tool }]);
      const { project, vendor } = importVendorProject(all);
      expect(vendor.missing).toEqual([]);
      expect(vendor.left.length).toBe(left ?? 0);
      expect(partCode(project.constraints!.device!)).toBe(part);
      expect(project.modules.find(m => m.id === project.top)?.name).toBe('top');
      expect(project.modules.filter(m => !m.external && m.name !== 'top_tb').map(m => m.name).sort()).toEqual(design);
      expect(project.modules.find(m => m.name === 'top')!.instances.length).toBe(2);
      expect(places(project.constraints!)).toEqual({ clk: 'W5', 'led[0]': 'U16', 'led[1]': 'E19' });
      expect(project.constraints!.pins.find(p => p.port === 'rst_n')?.pull).toBe('up');
      expect(project.constraints!.clocks.map(k => [k.port, k.periodNs])).toEqual([['clk', 10]]);
      expect(project.importInfo!.files.some(f => f.path.endsWith('sizes.vh'))).toBe(true);
    });
    it(`writes a project for ${tool} that reads back the same`, () => {
      const first = importVendorProject(all).project, out = exportVendorProject(first, tool);
      expect(Object.values(out.files)).toContain(divider);
      expect(Object.values(out.files)).toContain(blink);
      const again = importVendorProject(Object.entries(out.files).map(([p, content]) => ({ path: `else/${p}`, content })));
      expect(again.vendor.tool).toBe(tool);
      expect(again.vendor.missing).toEqual([]);
      expect(partCode(again.project.constraints!.device!)).toBe(part);
      expect(again.vendor.top).toBe('top');
      expect(again.project.constraints!.pins).toEqual(first.constraints!.pins);
      expect(again.project.constraints!.clocks).toEqual(first.constraints!.clocks);
      const kept = (p: typeof first) => (p.constraints!.other ?? []).flatMap(o => o.lines).filter(l => !l.startsWith('derive_')).sort();
      expect(kept(again.project)).toEqual(kept(first));
      expect(again.project.importInfo!.files.filter(f => f.simulation).length).toBe(tool === 'quartus' ? 0 : first.importInfo!.files.filter(f => f.simulation).length);
    });
  }
  it('moves a Vivado project to an Arria 10', () => {
    const { project } = importVendorProject([...sources, ...projects.vivado.files]);
    expect(() => exportVendorProject(project, 'quartus')).toThrow(/Vivado/);
    const out = exportVendorProject(project, 'quartus', readPart('10AX115S2F45I1SG')), qsf = out.files['demo.qsf'];
    expect(qsf).toContain('FAMILY "Arria 10"');
    expect(qsf).toContain('VERILOG_MACRO "FAST=1"');
    expect(qsf).not.toContain('set_location_assignment');
    expect(out.files['demo.sdc']).toContain('-period 10.000');
    expect(out.files['demo.sdc']).toContain('set_false_path -from [get_ports rst_n]');
    expect(out.notes.some(n => /pin places/.test(n))).toBe(true);
    expect(out.notes.some(n => /pll\.xci/.test(n))).toBe(true);
    expect(importVendorProject(Object.entries(out.files).map(([path, content]) => ({ path, content }))).project.modules.length).toBe(3);
  });
  it('writes a changed module anew and leaves the others alone', () => {
    const { project } = importVendorProject([...sources, ...projects.diamond.files]);
    project.modules.find(m => m.name === 'divider')!.ports.push({ id: 'new', name: 'extra', direction: 'input', type: 'wire' });
    const out = exportVendorProject(project, 'diamond');
    expect(Object.values(out.files)).toContain(blink);
    expect(Object.values(out.files)).not.toContain(divider);
    expect(Object.values(out.files).some(t => /module divider[\s\S]*extra/.test(t))).toBe(true);
    expect(out.notes.some(n => /divider\.v/.test(n))).toBe(true);
  });
  it('reads the script that Vivado writes for a project', () => {
    const script = `set origin_dir "."
create_project \${_xil_proj_name_} ./x -part xc7a35tcpg236-1
if {[string equal [get_filesets -quiet sources_1] ""]} {
  create_fileset -srcset sources_1
}
set obj [get_filesets sources_1]
set files [list \\
 [file normalize "\${origin_dir}/../rtl/top.v"] \\
 [file normalize "\${origin_dir}/../rtl/divider.v"] \\
 [file normalize "\${origin_dir}/../rtl/blink.vhd"] \\
]
add_files -norecurse -fileset $obj $files
set_property -name "top" -value "top" -objects $obj
set obj [get_filesets sim_1]
add_files -norecurse -fileset $obj [list [file normalize "\${origin_dir}/../sim/top_tb.v"]]
set_property -name "top" -value "top_tb" -objects $obj
`;
    const v = readVendorProject('work/viv/make.tcl', [...sources, file('work/viv/make.tcl', script)]);
    expect([v.tool, v.top, v.sources.map(s => [s.path.split('/').pop(), !!s.simulation])]).toEqual(['vivado', 'top', [['top.v', false], ['divider.v', false], ['blink.vhd', false], ['top_tb.v', true]]]);
  });
  it('finds sources of a project made on another computer', () => {
    const qsf = 'set_global_assignment -name DEVICE 10AX115S2F45I1SG\nset_global_assignment -name TOP_LEVEL_ENTITY top\nset_global_assignment -name VERILOG_FILE "C:\\\\work\\\\RTL\\\\Top.v"\nset_global_assignment -name VERILOG_FILE C:/gone/away.v\n';
    const v = readVendorProject('p.qsf', [...sources, file('p.qsf', qsf)]);
    expect(v.sources.map(s => s.path)).toEqual(['work/rtl/top.v']);
    expect(v.missing).toEqual(['C:/gone/away.v']);
  });
  it('splits Tcl into commands', () => {
    expect(tclCommands('a {b c} "d e"; # no\nf [g h]')).toEqual([['a', '{b c}', '"d e"'], ['f', '[g h]']]);
  });
  it('keeps constraint lines it has no field for', () => {
    expect(parsePinFile(xdc, 'xdc').other![0].lines.length).toBe(2);
  });
});
