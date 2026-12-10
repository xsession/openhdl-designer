// A small XML reader and writer, enough for IP-XACT documents. Namespace prefixes are dropped on reading.
export interface XmlNode { name: string; attributes: Record<string, string>; children: XmlNode[]; text: string }

const entities: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (all, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : entities[e] ?? all);
export const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const local = (name: string) => name.slice(name.indexOf(':') + 1);

export function parseXml(source: string): XmlNode {
  const root: XmlNode = { name: '#document', attributes: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) stack[stack.length - 1].text += decode(source.slice(i, lt));
    if (source.startsWith('<!--', lt)) { const end = source.indexOf('-->', lt); if (end < 0) throw new Error('Unterminated comment'); i = end + 3; continue; }
    if (source.startsWith('<![CDATA[', lt)) { const end = source.indexOf(']]>', lt); if (end < 0) throw new Error('Unterminated CDATA'); stack[stack.length - 1].text += source.slice(lt + 9, end); i = end + 3; continue; }
    if (source[lt + 1] === '?' || source[lt + 1] === '!') { const end = source.indexOf('>', lt); if (end < 0) throw new Error('Unterminated declaration'); i = end + 1; continue; }
    const gt = source.indexOf('>', lt);
    if (gt < 0) throw new Error('Unterminated tag');
    let tag = source.slice(lt + 1, gt);
    if (tag[0] === '/') {
      const name = local(tag.slice(1).trim());
      const open = stack.pop();
      if (!open || open.name !== name || !stack.length) throw new Error(`Unexpected </${name}>`);
      open.text = open.text.trim();
    } else {
      const selfClosing = tag.endsWith('/');
      if (selfClosing) tag = tag.slice(0, -1);
      const m = tag.match(/^([^\s]+)([\s\S]*)$/)!;
      const node: XmlNode = { name: local(m[1]), attributes: {}, children: [], text: '' };
      for (const a of m[2].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) if (!a[1].startsWith('xmlns')) node.attributes[local(a[1])] = decode(a[2] ?? a[3] ?? '');
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) stack.push(node);
    }
    i = gt + 1;
  }
  if (stack.length !== 1) throw new Error(`Unclosed <${stack[stack.length - 1].name}>`);
  if (root.children.length !== 1) throw new Error('The document needs exactly one root element');
  return root.children[0];
}

export const child = (node: XmlNode | undefined, name: string) => node?.children.find(c => c.name === name);
export const children = (node: XmlNode | undefined, name: string) => node?.children.filter(c => c.name === name) ?? [];
export const text = (node: XmlNode | undefined, name: string) => child(node, name)?.text;
/** Follows a path of element names. */
export const at = (node: XmlNode | undefined, ...path: string[]) => path.reduce<XmlNode | undefined>((n, name) => child(n, name), node);

export type XmlItem = [string, Record<string, string> | null, string | XmlItem[] | undefined | null] | null | undefined | false;
/** Builds an element; items that are null or have undefined content are left out. */
export function el(name: string, content: string | Array<XmlItem> | undefined | null, attributes: Record<string, string> | null = null): XmlItem {
  return [name, attributes, content];
}
export function writeXml(item: XmlItem, prefix = 'ipxact', depth = 0): string {
  if (!item) return '';
  const [name, attributes, content] = item;
  if (content === undefined || content === null) return '';
  const pad = '  '.repeat(depth);
  const tag = `${prefix}:${name}`;
  const attrs = Object.entries(attributes ?? {}).map(([k, v]) => ` ${k.includes(':') ? k : k}="${escapeXml(v)}"`).join('');
  if (typeof content === 'string') return `${pad}<${tag}${attrs}>${escapeXml(content)}</${tag}>\n`;
  const inner = content.map(c => writeXml(c, prefix, depth + 1)).join('');
  return inner ? `${pad}<${tag}${attrs}>\n${inner}${pad}</${tag}>\n` : `${pad}<${tag}${attrs}/>\n`;
}
