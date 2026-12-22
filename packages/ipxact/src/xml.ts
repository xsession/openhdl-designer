// XML for IP-XACT documents: the shared reader, ways to walk its tree, and a writer.
import type { XmlNode } from '@openhdl/model';
export { parseXml, type XmlNode } from '@openhdl/model';

export const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
