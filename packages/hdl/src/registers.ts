// Register bank generation from a memory map: SystemVerilog with a bus front end, a C header and a Markdown page.
import { hex, parseNumber, type Access, type Field, type MemoryMap, type ModuleModel, type Register } from '@openhdl/model';

export type RegisterBus = 'apb4' | 'axi4lite' | 'wishbone' | 'avalon_mm';
export const registerBuses: RegisterBus[] = ['apb4', 'axi4lite', 'wishbone', 'avalon_mm'];

interface FlatRegister { name: string; address: number; size: number; reset: number; register: Register; fields: Field[] }

const ident = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');
const mask = (width: number) => (width >= 32 ? 0xffffffff : (2 ** width) - 1);

/** The registers of a map in address order, arrays unrolled, each with at least one field. */
export function flattenRegisters(map: MemoryMap): FlatRegister[] {
  const unit = map.addressUnitBits ?? 8;
  const out: FlatRegister[] = [];
  for (const block of map.addressBlocks) {
    if ((block.usage ?? 'register') !== 'register') continue;
    for (const register of block.registers) {
      const count = Math.max(1, register.dim ?? 1);
      const fields = register.fields.length ? register.fields
        : [{ id: register.id, name: 'value', bitOffset: 0, bitWidth: register.size, access: register.access, reset: register.reset } as Field];
      for (let i = 0; i < count; i++) {
        const address = parseNumber(block.baseAddress) + parseNumber(register.offset) + i * Math.ceil(register.size / unit);
        let reset = parseNumber(register.reset, 0);
        for (const f of fields) if (f.reset !== undefined && f.reset !== '') reset = (reset & ~(mask(f.bitWidth) << f.bitOffset) | ((parseNumber(f.reset) & mask(f.bitWidth)) << f.bitOffset)) >>> 0;
        out.push({ name: ident(count > 1 ? `${register.name}_${i}` : register.name), address, size: register.size, reset, register, fields });
      }
    }
  }
  return out.sort((a, b) => a.address - b.address);
}

const accessOf = (f: Field, r: Register): Access => f.access ?? r.access ?? 'read-write';
const sticky = (f: Field) => f.modifiedWrite === 'oneToClear' || f.modifiedWrite === 'zeroToClear' || f.modifiedWrite === 'clear';

export interface RegisterBankOptions { bus?: RegisterBus; moduleName?: string; dataWidth?: number }

/** A SystemVerilog register bank. Field ports: `<reg>_<field>_o` (stored), `_i` (read back), `_set_i` (sticky status). */
export function generateRegisterBank(map: MemoryMap, options: RegisterBankOptions = {}): string {
  const bus = options.bus ?? 'apb4';
  const registers = flattenRegisters(map);
  const dataWidth = options.dataWidth ?? Math.max(8, ...map.addressBlocks.map(b => b.width || 32));
  const bytes = dataWidth / 8;
  const top = Math.max(bytes, ...registers.map(r => r.address + bytes));
  const addressWidth = Math.max(2, Math.ceil(Math.log2(top)));
  const name = options.moduleName ?? `${ident(map.name)}_regs`;
  const ports: string[] = [], declarations: string[] = [], writes: string[] = [], resets: string[] = [], reads: string[] = [], hw: string[] = [], strobes: string[] = [];
  const range = (w: number) => (w > 1 ? `[${w - 1}:0] ` : '');
  const sv = (value: number, width: number) => `${width}'h${(value >>> 0).toString(16)}`;

  for (const r of registers) {
    const parts: string[] = [];
    ports.push(`  output logic ${r.name}_wr_o`, `  output logic ${r.name}_rd_o`);
    strobes.push(`  assign ${r.name}_wr_o = wr_en && wr_addr == ${sv(r.address, addressWidth)};`, `  assign ${r.name}_rd_o = rd_en && rd_addr == ${sv(r.address, addressWidth)};`);
    const fieldWrites: string[] = [];
    for (const f of [...r.fields].sort((a, b) => b.bitOffset - a.bitOffset)) {
      const fname = `${r.name}_${ident(f.name)}`;
      const access = accessOf(f, r.register);
      const slice = f.bitWidth > 1 ? `[${f.bitOffset + f.bitWidth - 1}:${f.bitOffset}]` : `[${f.bitOffset}]`;
      const resetValue = sv((r.reset >>> f.bitOffset) & mask(f.bitWidth), f.bitWidth);
      if (access === 'read-only' && !sticky(f)) {
        ports.push(`  input  logic ${range(f.bitWidth)}${fname}_i`);
        parts.push({ slice, text: `${fname}_i` } as any);
      } else {
        ports.push(`  output logic ${range(f.bitWidth)}${fname}_o`);
        declarations.push(`  logic ${range(f.bitWidth)}${fname}_q;`, `  assign ${fname}_o = ${fname}_q;`);
        resets.push(`      ${fname}_q <= ${resetValue};`);
        const data = `wr_data${slice}`;
        let next = data;
        if (f.modifiedWrite === 'oneToClear') next = `${fname}_q & ~${data}`;
        else if (f.modifiedWrite === 'oneToSet') next = `${fname}_q | ${data}`;
        else if (f.modifiedWrite === 'oneToToggle') next = `${fname}_q ^ ${data}`;
        else if (f.modifiedWrite === 'zeroToClear') next = `${fname}_q & ${data}`;
        else if (f.modifiedWrite === 'zeroToSet') next = `${fname}_q | ~${data}`;
        else if (f.modifiedWrite === 'clear') next = `'0`;
        else if (f.modifiedWrite === 'set') next = `'1`;
        if (sticky(f)) next = `(${next}) | ${fname}_set_i`;
        if (access !== 'read-only') fieldWrites.push(`        ${fname}_q <= ${next};`);
        if (sticky(f)) { ports.push(`  input  logic ${range(f.bitWidth)}${fname}_set_i`); hw.push(`      ${fname}_q <= ${fname}_q | ${fname}_set_i;`); }
        if (f.readAction === 'clear') hw.push(`      if (${r.name}_rd_o) ${fname}_q <= '0;`);
        parts.push({ slice, text: access === 'write-only' ? `${f.bitWidth}'d0` : `${fname}_q` } as any);
      }
    }
    if (fieldWrites.length) writes.push(`      if (${r.name}_wr_o) begin\n${fieldWrites.join('\n')}\n      end`);
    const assigns = (parts as any[]).map(p => `        rd_data${p.slice} = ${p.text};`).join('\n');
    reads.push(`      ${sv(r.address, addressWidth)}: begin\n${assigns}\n      end`);
  }

  const front = busFrontEnd(bus, addressWidth, dataWidth);
  return `// Register bank for memory map ${map.name}, ${bus} front end. Generated by OpenHDL Designer; do not edit.
\`default_nettype none
module ${name} (
  input  logic clk,
  input  logic rst_n,
${[...front.ports, ...ports].join(',\n')}
);
  logic wr_en, rd_en;
  logic [${addressWidth - 1}:0] wr_addr, rd_addr;
  logic [${dataWidth - 1}:0] wr_data, rd_data;

${front.body}

${declarations.join('\n')}

${strobes.join('\n')}

  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin
${resets.join('\n') || '      ;'}
    end else begin
${hw.join('\n')}
${writes.join('\n')}
    end
  end

  always_comb begin
    rd_data = '0;
    case (rd_addr)
${reads.join('\n')}
      default: rd_data = '0;
    endcase
  end
endmodule
\`default_nettype wire
`;
}

function busFrontEnd(bus: RegisterBus, aw: number, dw: number): { ports: string[]; body: string } {
  const a = `[${aw - 1}:0]`, d = `[${dw - 1}:0]`, s = `[${dw / 8 - 1}:0]`;
  if (bus === 'apb4') return {
    ports: [`  input  logic ${a} paddr`, '  input  logic psel', '  input  logic penable', '  input  logic pwrite', `  input  logic ${d} pwdata`, `  output logic ${d} prdata`, '  output logic pready', '  output logic pslverr'],
    body: `  assign wr_en = psel && penable && pwrite;
  assign rd_en = psel && penable && !pwrite;
  assign wr_addr = paddr;
  assign rd_addr = paddr;
  assign wr_data = pwdata;
  assign prdata = rd_data;
  assign pready = 1'b1;
  assign pslverr = 1'b0;`,
  };
  if (bus === 'wishbone') return {
    ports: [`  input  logic ${a} wb_adr_i`, `  input  logic ${d} wb_dat_i`, `  output logic ${d} wb_dat_o`, '  input  logic wb_we_i', `  input  logic ${s} wb_sel_i`, '  input  logic wb_stb_i', '  input  logic wb_cyc_i', '  output logic wb_ack_o'],
    body: `  assign wr_en = wb_cyc_i && wb_stb_i && wb_we_i && !wb_ack_o;
  assign rd_en = wb_cyc_i && wb_stb_i && !wb_we_i && !wb_ack_o;
  assign wr_addr = wb_adr_i;
  assign rd_addr = wb_adr_i;
  assign wr_data = wb_dat_i;
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin wb_ack_o <= 1'b0; wb_dat_o <= '0; end
    else begin wb_ack_o <= wb_cyc_i && wb_stb_i && !wb_ack_o; wb_dat_o <= rd_data; end
  end`,
  };
  if (bus === 'avalon_mm') return {
    ports: [`  input  logic ${a} avs_address`, '  input  logic avs_read', '  input  logic avs_write', `  input  logic ${d} avs_writedata`, `  output logic ${d} avs_readdata`, '  output logic avs_waitrequest'],
    body: `  assign wr_en = avs_write;
  assign rd_en = avs_read;
  assign wr_addr = avs_address;
  assign rd_addr = avs_address;
  assign wr_data = avs_writedata;
  assign avs_readdata = rd_data;
  assign avs_waitrequest = 1'b0;`,
  };
  return {
    ports: [`  input  logic ${a} s_axi_awaddr`, '  input  logic s_axi_awvalid', '  output logic s_axi_awready', `  input  logic ${d} s_axi_wdata`, `  input  logic ${s} s_axi_wstrb`, '  input  logic s_axi_wvalid', '  output logic s_axi_wready',
      '  output logic [1:0] s_axi_bresp', '  output logic s_axi_bvalid', '  input  logic s_axi_bready', `  input  logic ${a} s_axi_araddr`, '  input  logic s_axi_arvalid', '  output logic s_axi_arready',
      `  output logic ${d} s_axi_rdata`, '  output logic [1:0] s_axi_rresp', '  output logic s_axi_rvalid', '  input  logic s_axi_rready'],
    body: `  // A write is taken when address and data are both offered and no response is pending.
  assign wr_en = s_axi_awvalid && s_axi_wvalid && !s_axi_bvalid;
  assign s_axi_awready = wr_en;
  assign s_axi_wready = wr_en;
  assign wr_addr = s_axi_awaddr;
  assign wr_data = s_axi_wdata;
  assign s_axi_bresp = 2'b00;
  assign rd_en = s_axi_arvalid && !s_axi_rvalid;
  assign s_axi_arready = rd_en;
  assign rd_addr = s_axi_araddr;
  assign s_axi_rresp = 2'b00;
  always_ff @(posedge clk or negedge rst_n) begin
    if (!rst_n) begin s_axi_bvalid <= 1'b0; s_axi_rvalid <= 1'b0; s_axi_rdata <= '0; end
    else begin
      if (wr_en) s_axi_bvalid <= 1'b1; else if (s_axi_bready) s_axi_bvalid <= 1'b0;
      if (rd_en) begin s_axi_rvalid <= 1'b1; s_axi_rdata <= rd_data; end
      else if (s_axi_rready) s_axi_rvalid <= 1'b0;
    end
  end`,
  };
}

/** A C header with register offsets, field masks and positions. */
export function generateCHeader(component: ModuleModel): string {
  const guard = `${ident(component.name).toUpperCase()}_REGS_H`;
  const lines = [`/* Register definitions of ${component.name}. Generated by OpenHDL Designer; do not edit. */`, `#ifndef ${guard}`, `#define ${guard}`, '', '#include <stdint.h>', ''];
  for (const map of component.memoryMaps ?? []) {
    const prefix = `${ident(component.name)}_${ident(map.name)}`.toUpperCase();
    lines.push(`/* Memory map ${map.name} */`);
    for (const r of flattenRegisters(map)) {
      const rn = `${prefix}_${r.name.toUpperCase()}`;
      lines.push(`#define ${rn}_OFFSET ${hex(r.address, 4)}u`, `#define ${rn}_RESET ${hex(r.reset, 8)}u`);
      for (const f of r.register.fields) {
        const fn = `${rn}_${ident(f.name).toUpperCase()}`;
        lines.push(`#define ${fn}_POS ${f.bitOffset}u`, `#define ${fn}_MASK ${hex((mask(f.bitWidth) << f.bitOffset) >>> 0, 8)}u`);
        for (const e of f.enumeratedValues ?? []) lines.push(`#define ${fn}_${ident(e.name).toUpperCase()} ${hex(parseNumber(e.value))}u`);
      }
      lines.push('');
    }
  }
  lines.push(`#endif /* ${guard} */`, '');
  return lines.join('\n');
}

/** A Markdown page describing every register and field. */
export function generateRegisterDoc(component: ModuleModel): string {
  const lines = [`# ${component.name} registers`, ''];
  for (const map of component.memoryMaps ?? []) {
    lines.push(`## Memory map ${map.name}`, '', map.description ?? '', '', '| Offset | Register | Reset | Access | Description |', '|---|---|---|---|---|');
    const registers = flattenRegisters(map);
    for (const r of registers) lines.push(`| ${hex(r.address, 4)} | ${r.name} | ${hex(r.reset, Math.ceil(r.size / 4))} | ${r.register.access ?? 'read-write'} | ${r.register.description ?? ''} |`);
    for (const r of registers) {
      lines.push('', `### ${r.name} (${hex(r.address, 4)})`, '', '| Bits | Field | Access | Reset | Description |', '|---|---|---|---|---|');
      for (const f of [...r.fields].sort((a, b) => b.bitOffset - a.bitOffset)) {
        const bits = f.bitWidth > 1 ? `${f.bitOffset + f.bitWidth - 1}:${f.bitOffset}` : `${f.bitOffset}`;
        lines.push(`| ${bits} | ${f.name} | ${accessOf(f, r.register)}${f.modifiedWrite ? `, ${f.modifiedWrite}` : ''} | ${hex((r.reset >>> f.bitOffset) & mask(f.bitWidth))} | ${f.description ?? ''} |`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}
