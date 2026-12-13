/**
 * Minimal XML reader for workout files: elements, attributes, text. No DTDs or namespaces,
 * which .zwo files never use. Runs in Node (tests) and the browser alike.
 */
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      // Out-of-range references (e.g. &#x110000;) stay as written instead of failing the whole file.
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export function parseXml(src: string): XmlNode {
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const s = src.replace(/^﻿/, '');
  const tag = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>\/]+))*)\s*(\/?)>/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tag.exec(s))) {
    const top = stack[stack.length - 1];
    top.text += decodeEntities(s.slice(last, m.index));
    last = tag.lastIndex;
    if (m[1] !== undefined) {
      top.text += m[1];
    } else if (m[2]) {
      // close tag: pop to the matching element (tolerates sloppy nesting)
      const i = stack.map((n) => n.name.toLowerCase()).lastIndexOf(m[2].toLowerCase());
      if (i > 0) stack.length = i;
    } else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\/]+))/g)) attrs[a[1]] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
      const node: XmlNode = { name: m[3], attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    }
  }
  if (!root.children.length) throw new Error('not XML');
  return root;
}

/** Case-insensitive child lookup. */
export function child(n: XmlNode, name: string): XmlNode | undefined {
  return n.children.find((c) => c.name.toLowerCase() === name.toLowerCase());
}

/** Case-insensitive attribute lookup. */
export function attr(n: XmlNode, name: string): string | undefined {
  const k = Object.keys(n.attrs).find((a) => a.toLowerCase() === name.toLowerCase());
  return k === undefined ? undefined : n.attrs[k];
}
