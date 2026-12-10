import { describe, expect, it } from 'vitest';
import { demoSoc, checkIntegrity, vlnvKey } from '@openhdl/model';
import { generateProject } from '@openhdl/hdl';
import { exportLibrary, importDocuments, parseXml, readDocument } from '@openhdl/ipxact';

describe('IP-XACT', () => {
  const project = demoSoc();
  const library = exportLibrary(project);
  const files = Object.entries(library).map(([path, content]) => ({ path, content }));

  it('writes well-formed 1685-2014 documents', () => {
    expect(files.length).toBeGreaterThan(8);
    for (const f of files) {
      const root = parseXml(f.content);
      expect(['component', 'design', 'busDefinition', 'abstractionDefinition'], f.path).toContain(root.name);
      expect(f.content).toContain('http://www.accellera.org/XMLSchema/IPXACT/1685-2014');
    }
  });
  it('reads a component back with its interfaces and registers', () => {
    const xml = files.find(f => /timer\.[^/]*xml$/.test(f.path))!.content;
    const doc = readDocument(xml);
    if (doc.kind !== 'component') throw new Error(doc.kind);
    const original = project.modules.find(m => m.name === 'timer')!;
    expect(doc.module.ports.map(p => [p.name, p.direction, p.width])).toEqual(original.ports.map(p => [p.name, p.direction, p.width]));
    expect(doc.module.busInterfaces!.map(b => [b.name, b.mode, vlnvKey(b.busType), b.portMaps.length]))
      .toEqual(original.busInterfaces!.map(b => [b.name, b.mode, vlnvKey(b.busType), b.portMaps.length]));
    const regs = (m: typeof original) => m.memoryMaps![0].addressBlocks[0].registers.map(r => [r.name, r.offset, r.fields.map(f => [f.name, f.bitOffset, f.bitWidth, f.access])]);
    expect(regs(doc.module)).toEqual(regs(original));
  });
  it('rebuilds the design from the exported library', () => {
    const empty = { ...project, modules: [], busDefinitions: [], topModuleId: undefined } as unknown as typeof project;
    const result = importDocuments(empty, files);
    const top = result.project.modules.find(m => m.name === 'demo_soc')!;
    const original = project.modules.find(m => m.name === 'demo_soc')!;
    expect(result.project.modules.map(m => m.name).sort()).toEqual(project.modules.map(m => m.name).sort());
    expect(top.instances.map(i => i.name).sort()).toEqual(original.instances.map(i => i.name).sort());
    expect(top.interconnections!.length).toBe(original.interconnections!.length);
    const rebuilt = { ...result.project, topModuleId: top.id };
    expect(checkIntegrity(rebuilt).filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    expect(generateProject(rebuilt)['demo_soc.sv']).toContain('.paddr(u_boot_apb_m_paddr)');
  });
  it('reads the 2009 (spirit) names', () => {
    const xml = files.find(f => /timer\.[^/]*xml$/.test(f.path))!.content.replaceAll('ipxact:', 'spirit:').replaceAll('xmlns:ipxact', 'xmlns:spirit');
    expect(readDocument(xml).kind).toBe('component');
  });
});
