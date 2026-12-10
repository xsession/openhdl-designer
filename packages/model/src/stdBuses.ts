import type { BusDefinition, LogicalPort } from './component.js';

const p = (name: string, direction: LogicalPort['direction'], width?: number, extra: Partial<LogicalPort> = {}): LogicalPort =>
  ({ name, direction, width, ...extra });
const def = (name: string, version: string, description: string, logicalPorts: LogicalPort[], addressable = false): BusDefinition =>
  ({ vlnv: { vendor: 'openhdl', library: 'bus', name, version }, description, addressable, directConnection: true, logicalPorts, builtin: true });

/** Buses every project knows. Signal names follow the public specifications; directions are the master's. */
export const standardBuses: BusDefinition[] = [
  def('clock', '1.0', 'A clock from its source to its users', [p('CLK', 'out', 1, { qualifier: 'clock', required: true })]),
  def('reset', '1.0', 'A reset from its source to its users', [p('RST', 'out', 1, { qualifier: 'reset', required: true })]),
  def('interrupt', '1.0', 'A level interrupt request; the master is the requester', [p('IRQ', 'out', undefined, { required: true })]),
  def('apb4', '4.0', 'AMBA APB4', [
    p('PADDR', 'out', undefined, { qualifier: 'address', required: true }), p('PSEL', 'out', 1, { required: true }),
    p('PENABLE', 'out', 1, { required: true }), p('PWRITE', 'out', 1, { required: true }),
    p('PWDATA', 'out', undefined, { qualifier: 'data' }), p('PSTRB', 'out'), p('PPROT', 'out', 3),
    p('PRDATA', 'in', undefined, { qualifier: 'data' }), p('PREADY', 'in', 1), p('PSLVERR', 'in', 1),
  ], true),
  def('axi4lite', '4.0', 'AMBA AXI4-Lite', [
    p('AWADDR', 'out', undefined, { qualifier: 'address', required: true }), p('AWPROT', 'out', 3),
    p('AWVALID', 'out', 1, { required: true }), p('AWREADY', 'in', 1, { required: true }),
    p('WDATA', 'out', undefined, { qualifier: 'data', required: true }), p('WSTRB', 'out'),
    p('WVALID', 'out', 1, { required: true }), p('WREADY', 'in', 1, { required: true }),
    p('BRESP', 'in', 2), p('BVALID', 'in', 1, { required: true }), p('BREADY', 'out', 1, { required: true }),
    p('ARADDR', 'out', undefined, { qualifier: 'address', required: true }), p('ARPROT', 'out', 3),
    p('ARVALID', 'out', 1, { required: true }), p('ARREADY', 'in', 1, { required: true }),
    p('RDATA', 'in', undefined, { qualifier: 'data', required: true }), p('RRESP', 'in', 2),
    p('RVALID', 'in', 1, { required: true }), p('RREADY', 'out', 1, { required: true }),
  ], true),
  def('axi4stream', '4.0', 'AMBA AXI4-Stream', [
    p('TDATA', 'out', undefined, { qualifier: 'data' }), p('TVALID', 'out', 1, { required: true }), p('TREADY', 'in', 1),
    p('TLAST', 'out', 1), p('TKEEP', 'out'), p('TSTRB', 'out'), p('TID', 'out'), p('TDEST', 'out'), p('TUSER', 'out'),
  ]),
  def('wishbone', 'b4', 'Wishbone B4 classic', [
    p('ADR', 'out', undefined, { qualifier: 'address', required: true }), p('DAT_W', 'out', undefined, { qualifier: 'data' }),
    p('DAT_R', 'in', undefined, { qualifier: 'data' }), p('WE', 'out', 1, { required: true }), p('SEL', 'out'),
    p('STB', 'out', 1, { required: true }), p('CYC', 'out', 1, { required: true }), p('ACK', 'in', 1, { required: true }),
    p('ERR', 'in', 1), p('STALL', 'in', 1),
  ], true),
  def('avalon_mm', '1.0', 'Avalon memory mapped', [
    p('address', 'out', undefined, { qualifier: 'address', required: true }), p('read', 'out', 1), p('write', 'out', 1),
    p('writedata', 'out', undefined, { qualifier: 'data' }), p('readdata', 'in', undefined, { qualifier: 'data' }),
    p('byteenable', 'out'), p('waitrequest', 'in', 1), p('readdatavalid', 'in', 1), p('chipselect', 'out', 1),
  ], true),
  def('uart', '1.0', 'Asynchronous serial; the master drives TXD', [p('TXD', 'out', 1, { required: true }), p('RXD', 'in', 1), p('RTS', 'out', 1), p('CTS', 'in', 1)]),
  def('spi', '1.0', 'SPI; the master drives SCLK, MOSI and CS', [p('SCLK', 'out', 1, { qualifier: 'clock', required: true }), p('MOSI', 'out', 1), p('MISO', 'in', 1), p('CS', 'out')]),
  def('i2c', '1.0', 'I2C with separate line, output and output enable signals', [
    p('SCL_I', 'in', 1), p('SCL_O', 'out', 1), p('SCL_T', 'out', 1), p('SDA_I', 'in', 1), p('SDA_O', 'out', 1), p('SDA_T', 'out', 1),
  ]),
  def('gpio', '1.0', 'General purpose pins; the master is the controller', [p('GPIO_O', 'out'), p('GPIO_I', 'in'), p('GPIO_T', 'out')]),
];
