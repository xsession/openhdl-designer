// The demonstration project: a small system with an APB master, a timer with a register map and an LED counter.
import type { ModuleModel, Port, ProjectModel } from './index.js';
import type { BusInterface } from './component.js';

const port = (name: string, direction: Port['direction'], width?: number): Port => ({ id: `p-${name}`, name, direction, type: 'logic', width: width && width > 1 ? String(width) : undefined });
const scoped = (prefix: string, ports: Port[]) => ports.map(p => ({ ...p, id: `${prefix}-${p.name}` }));
const clockReset = (prefix: string): BusInterface[] => [
  { id: `${prefix}-if-clk`, name: 'clk', busType: 'openhdl:bus:clock:1.0', mode: 'slave', portMaps: [{ logical: 'CLK', physical: 'clk' }] },
  { id: `${prefix}-if-rst`, name: 'rst', busType: 'openhdl:bus:reset:1.0', mode: 'slave', portMaps: [{ logical: 'RST', physical: 'rst_n' }] },
];
const apbMaps = [['PADDR', 'paddr'], ['PSEL', 'psel'], ['PENABLE', 'penable'], ['PWRITE', 'pwrite'], ['PWDATA', 'pwdata'], ['PRDATA', 'prdata'], ['PREADY', 'pready']]
  .map(([logical, physical]) => ({ logical, physical }));
const base = (id: string, name: string, kind: ModuleModel['kind'], description: string): ModuleModel => ({
  schemaVersion: 2, id, name, language: 'systemverilog', kind, description, vlnv: { vendor: 'openhdl', library: 'demo', name, version: '1.0' },
  ports: [], instances: [], nets: [], generics: [], fsms: [], truthTables: [], textBlocks: [],
});

export function demoSoc(): ProjectModel {
  const timer: ModuleModel = {
    ...base('m-timer', 'timer', 'text', 'A periodic timer with an APB register map'),
    ports: scoped('timer', [port('clk', 'input'), port('rst_n', 'input'), port('paddr', 'input', 4), port('psel', 'input'), port('penable', 'input'), port('pwrite', 'input'),
      port('pwdata', 'input', 32), port('prdata', 'output', 32), port('pready', 'output'), port('tick', 'output'), port('irq', 'output')]),
    busInterfaces: [...clockReset('timer'),
      { id: 'timer-if-apb', name: 'apb_s', busType: 'openhdl:bus:apb4:4.0', mode: 'slave', portMaps: apbMaps, memoryMapRef: 'csr', description: 'Register access' },
      { id: 'timer-if-irq', name: 'irq', busType: 'openhdl:bus:interrupt:1.0', mode: 'master', portMaps: [{ logical: 'IRQ', physical: 'irq' }] }],
    memoryMaps: [{
      id: 'timer-map', name: 'csr', addressUnitBits: 8, description: 'Control and status registers',
      addressBlocks: [{
        id: 'timer-block', name: 'regs', baseAddress: '0x0', range: '0x10', width: 32, usage: 'register', access: 'read-write',
        registers: [
          { id: 'r-ctrl', name: 'CTRL', offset: '0x0', size: 32, description: 'Control', fields: [
            { id: 'f-en', name: 'enable', bitOffset: 0, bitWidth: 1, access: 'read-write', reset: '0', description: 'Run the counter' },
            { id: 'f-irqen', name: 'irq_en', bitOffset: 1, bitWidth: 1, access: 'read-write', reset: '0', description: 'Raise irq while STATUS.tick is set' }] },
          { id: 'r-period', name: 'PERIOD', offset: '0x4', size: 32, description: 'Counter period minus one', fields: [
            { id: 'f-period', name: 'value', bitOffset: 0, bitWidth: 16, access: 'read-write', reset: '0x9' }] },
          { id: 'r-count', name: 'COUNT', offset: '0x8', size: 32, description: 'Current count', fields: [
            { id: 'f-count', name: 'value', bitOffset: 0, bitWidth: 16, access: 'read-only', volatile: true }] },
          { id: 'r-status', name: 'STATUS', offset: '0xC', size: 32, description: 'Status', fields: [
            { id: 'f-tick', name: 'tick', bitOffset: 0, bitWidth: 1, access: 'read-write', modifiedWrite: 'oneToClear', reset: '0', description: 'Set when the counter wraps; write 1 to clear' }] },
        ],
      }],
    }],
    textBlocks: [{ id: 't-timer', name: 'implementation', language: 'systemverilog', placement: 'concurrent', content:
`logic        ctrl_enable, ctrl_irq_en, status_tick, wrap;
logic [15:0] period, count;

timer_csr_regs u_regs (
  .clk(clk), .rst_n(rst_n),
  .paddr(paddr), .psel(psel), .penable(penable), .pwrite(pwrite), .pwdata(pwdata),
  .prdata(prdata), .pready(pready), .pslverr(),
  .CTRL_wr_o(), .CTRL_rd_o(), .CTRL_irq_en_o(ctrl_irq_en), .CTRL_enable_o(ctrl_enable),
  .PERIOD_wr_o(), .PERIOD_rd_o(), .PERIOD_value_o(period),
  .COUNT_wr_o(), .COUNT_rd_o(), .COUNT_value_i(count),
  .STATUS_wr_o(), .STATUS_rd_o(), .STATUS_tick_o(status_tick), .STATUS_tick_set_i(wrap)
);

assign wrap = ctrl_enable && count == period;
assign tick = wrap;
assign irq  = status_tick && ctrl_irq_en;

always_ff @(posedge clk or negedge rst_n) begin
  if (!rst_n) count <= '0;
  else if (!ctrl_enable || wrap) count <= '0;
  else count <= count + 16'd1;
end` }],
  };

  const boot: ModuleModel = {
    ...base('m-boot', 'apb_boot', 'fsm', 'Writes the timer period and starts it after reset'),
    ports: scoped('boot', [port('clk', 'input'), port('rst_n', 'input'), port('paddr', 'output', 4), port('psel', 'output'), port('penable', 'output'), port('pwrite', 'output'),
      port('pwdata', 'output', 32), port('prdata', 'input', 32), port('pready', 'input'), port('done', 'output')]),
    busInterfaces: [...clockReset('boot'), { id: 'boot-if-apb', name: 'apb_m', busType: 'openhdl:bus:apb4:4.0', mode: 'master', portMaps: apbMaps, addressSpaceRef: 'apb', description: 'Peripheral bus' }],
    addressSpaces: [{ id: 'boot-space', name: 'apb', range: '0x10', width: 32, addressUnitBits: 8 }],
    fsms: [{
      id: 'fsm-boot', name: 'boot', clock: 'clk', reset: 'rst_n', resetActive: 'low', resetAsync: true,
      states: [
        { id: 's-idle', name: 'IDLE', position: { x: 60, y: 140 }, initial: true }, { id: 's-setup0', name: 'SETUP0', position: { x: 240, y: 60 } },
        { id: 's-access0', name: 'ACCESS0', position: { x: 430, y: 60 } }, { id: 's-setup1', name: 'SETUP1', position: { x: 430, y: 220 } },
        { id: 's-access1', name: 'ACCESS1', position: { x: 240, y: 220 } }, { id: 's-done', name: 'DONE', position: { x: 60, y: 300 }, final: true },
      ],
      transitions: [
        { id: 'tr0', from: 's-idle', to: 's-setup0' }, { id: 'tr1', from: 's-setup0', to: 's-access0' },
        { id: 'tr2', from: 's-access0', to: 's-setup1', condition: 'pready' }, { id: 'tr3', from: 's-setup1', to: 's-access1' },
        { id: 'tr4', from: 's-access1', to: 's-done', condition: 'pready' },
      ],
    }],
    textBlocks: [{ id: 't-boot', name: 'outputs', language: 'systemverilog', placement: 'concurrent', content:
`logic second;
assign second  = boot_state == SETUP1 || boot_state == ACCESS1;
assign psel    = boot_state != IDLE && boot_state != DONE;
assign penable = boot_state == ACCESS0 || boot_state == ACCESS1;
assign pwrite  = 1'b1;
assign paddr   = second ? 4'h0 : 4'h4;          // PERIOD first, then CTRL
assign pwdata  = second ? 32'd3 : 32'd4;        // period 4, then enable + irq_en
assign done    = boot_state == DONE;` }],
  };

  const leds: ModuleModel = {
    ...base('m-leds', 'led_counter', 'text', 'Counts timer ticks on the LEDs'),
    generics: [{ id: 'g-width', name: 'WIDTH', type: 'int', defaultValue: '8' }],
    ports: scoped('leds', [port('clk', 'input'), port('rst_n', 'input'), port('tick', 'input'), { ...port('led', 'output'), width: 'WIDTH' }]),
    busInterfaces: clockReset('leds'),
    textBlocks: [{ id: 't-leds', name: 'implementation', language: 'systemverilog', placement: 'concurrent', content:
`always_ff @(posedge clk or negedge rst_n) begin
  if (!rst_n) led <= '0;
  else if (tick) led <= led + 1'b1;
end` }],
  };

  const instance = (id: string, name: string, definition: ModuleModel, x: number, y: number) =>
    ({ id, name, module: definition.name, position: { x, y }, ports: definition.ports.map(p => ({ ...p, id: `${id}-${p.name}` })), connections: {}, parameters: {} as Record<string, string> });
  const uBoot = instance('i-boot', 'u_boot', boot, 260, 40), uTimer = instance('i-timer', 'u_timer', timer, 600, 40), uLeds = instance('i-leds', 'u_leds', leds, 600, 250);
  uLeds.parameters = { WIDTH: '8' };
  const top: ModuleModel = {
    ...base('m-top', 'demo_soc', 'block', 'Top level: boot sequencer, timer and LED counter'),
    ports: scoped('top', [port('clk', 'input'), port('rst_n', 'input'), port('led', 'output', 8), port('irq', 'output'), port('boot_done', 'output')]),
    busInterfaces: clockReset('top'),
    instances: [uBoot, uTimer, uLeds],
    nets: [
      { id: 'n-tick', name: 'tick', from: { instanceId: 'i-timer', portId: 'i-timer-tick' }, to: [{ instanceId: 'i-leds', portId: 'i-leds-tick' }] },
      { id: 'n-led', name: 'led', width: '8', from: { instanceId: 'i-leds', portId: 'i-leds-led' }, to: [{ portId: 'top-led' }] },
      { id: 'n-irq', name: 'irq', from: { instanceId: 'i-timer', portId: 'i-timer-irq' }, to: [{ portId: 'top-irq' }] },
      { id: 'n-done', name: 'boot_done', from: { instanceId: 'i-boot', portId: 'i-boot-done' }, to: [{ portId: 'top-boot_done' }] },
    ],
    interconnections: [
      { id: 'c-apb', name: 'apb', a: { instanceId: 'i-boot', busInterface: 'apb_m' }, b: { instanceId: 'i-timer', busInterface: 'apb_s' } },
      ...[uBoot, uTimer, uLeds].flatMap(i => [
        { id: `c-clk-${i.name}`, name: `clk_${i.name}`, a: { busInterface: 'clk' }, b: { instanceId: i.id, busInterface: 'clk' } },
        { id: `c-rst-${i.name}`, name: `rst_${i.name}`, a: { busInterface: 'rst' }, b: { instanceId: i.id, busInterface: 'rst' } }]),
    ],
  };

  return {
    schemaVersion: 2, name: 'demo-soc', top: top.id, modules: [top, boot, timer, leds], revision: 0,
    settings: { outputDirectory: 'generated', defaultLanguage: 'systemverilog', autoSave: true },
    constraints: {
      device: { family: 'iCE40', part: 'hx8k', package: 'ct256' },
      pins: [{ port: 'clk', location: 'J3' }, { port: 'rst_n', location: 'N3', pull: 'up' },
        ...['B5', 'B4', 'A2', 'A1', 'C5', 'C4', 'B3', 'C3'].map((location, bit) => ({ port: `led[${bit}]`, location }))],
      clocks: [{ name: 'clk', port: 'clk', periodNs: 83.333 }],
    },
    simulation: { simulator: 'iverilog', clock: 'clk', periodNs: 10, reset: 'rst_n', resetActive: 'low', resetNs: 25, runNs: 1200, stimulus: [], waveSignals: [] },
  };
}
