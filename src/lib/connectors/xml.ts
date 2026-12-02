/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A small XML reader for provider responses: S3 and S3-compatible stores
 * answer lists, multi-object deletes, copies and multipart steps in XML.
 *
 * WHAT IT READS. Elements, attributes and text, with the five predefined
 * entities, numeric character references and CDATA. Comments and processing
 * instructions are skipped.
 *
 * WHAT IT REFUSES. Any `<!DOCTYPE` or `<!ENTITY`, and any entity it doesn't
 * know. A document type is how XML is made to fetch files or expand to
 * gigabytes (XXE, the "billion laughs"), and no API response needs one, so
 * there is nothing to configure and nothing to get wrong. Also refused:
 * mismatched or unclosed tags, text outside the root, and nesting deeper than
 * MAX_DEPTH. Input size is already bounded by the connector's response cap.
 *
 * It keeps text exactly as written — no trimming — because an object key may
 * begin or end with a space.
 */

export interface XmlElement {
  /** The name as written, prefix included: `ListBucketResult`, `s3:Key`. */
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  /** This element's own text, entities decoded; for a container, usually whitespace. */
  text: string;
}

export class XmlError extends Error {
  constructor(message: string) {
    super(`XML: ${message}`);
    this.name = "XmlError";
  }
}

const MAX_DEPTH = 64;
const NAMED_ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

function decodeEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&([^;&\s]*);?/g, (match, ref: string) => {
    if (!match.endsWith(";")) throw new XmlError(`a bare "&" — write &amp; for an ampersand`);
    if (ref.startsWith("#x") || ref.startsWith("#X")) {
      return codePoint(Number.parseInt(ref.slice(2), 16), match);
    }
    if (ref.startsWith("#")) return codePoint(Number.parseInt(ref.slice(1), 10), match);
    const named = NAMED_ENTITIES[ref];
    if (named === undefined) throw new XmlError(`unknown entity ${match}`);
    return named;
  });
}

function codePoint(n: number, match: string): string {
  if (!Number.isInteger(n) || n < 1 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) {
    throw new XmlError(`invalid character reference ${match}`);
  }
  return String.fromCodePoint(n);
}

/** Index of the `>` closing the tag that opens at `from`, skipping quoted attribute values. */
function tagEnd(xml: string, from: number): number {
  let quote: string | null = null;
  for (let i = from + 1; i < xml.length; i++) {
    const c = xml[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ">") {
      return i;
    }
  }
  throw new XmlError("a tag is never closed with >");
}

function parseAttributes(raw: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const rest = raw.replace(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, (_, name: string, dq?: string, sq?: string) => {
    attributes[name] = decodeEntities(dq ?? sq ?? "");
    return "";
  });
  if (rest.trim()) throw new XmlError(`malformed attributes: ${rest.trim().slice(0, 40)}`);
  return attributes;
}

/** Parse a document and return its root element. */
export function parseXml(xml: string): XmlElement {
  const document: XmlElement = { name: "#document", attributes: {}, children: [], text: "" };
  const stack: XmlElement[] = [document];
  const top = () => stack[stack.length - 1];
  let i = 0;

  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt === -1) {
      top().text += decodeEntities(xml.slice(i));
      break;
    }
    if (lt > i) top().text += decodeEntities(xml.slice(i, lt));

    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt + 2);
      if (end === -1) throw new XmlError("a processing instruction is never closed");
      i = end + 2;
    } else if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      if (end === -1) throw new XmlError("a comment is never closed");
      i = end + 3;
    } else if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      if (end === -1) throw new XmlError("a CDATA section is never closed");
      top().text += xml.slice(lt + 9, end);
      i = end + 3;
    } else if (xml.startsWith("<!", lt)) {
      throw new XmlError("document type and entity declarations are refused");
    } else if (xml.startsWith("</", lt)) {
      const end = xml.indexOf(">", lt);
      if (end === -1) throw new XmlError("an end tag is never closed");
      const name = xml.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (!open || open === document || open.name !== name) {
        throw new XmlError(`</${name}> doesn't close <${open?.name ?? "nothing"}>`);
      }
      i = end + 1;
    } else {
      const end = tagEnd(xml, lt);
      let raw = xml.slice(lt + 1, end);
      const selfClosing = raw.endsWith("/");
      if (selfClosing) raw = raw.slice(0, -1);
      const name = /^[^\s/>]+/.exec(raw)?.[0];
      if (!name) throw new XmlError("a tag without a name");
      const element: XmlElement = {
        name,
        attributes: parseAttributes(raw.slice(name.length)),
        children: [],
        text: "",
      };
      if (top() === document && document.children.length > 0) {
        throw new XmlError("more than one root element");
      }
      top().children.push(element);
      if (!selfClosing) {
        if (stack.length > MAX_DEPTH) throw new XmlError(`nesting deeper than ${MAX_DEPTH}`);
        stack.push(element);
      }
      i = end + 1;
    }
  }

  if (stack.length !== 1) throw new XmlError(`<${top().name}> is never closed`);
  if (document.text.trim()) throw new XmlError("text outside the root element");
  const root = document.children[0];
  if (!root) throw new XmlError("no root element");
  return root;
}

/** `s3:Key` → `Key`. Lookups match on this, so a namespace prefix doesn't matter. */
export function localName(name: string): string {
  const colon = name.indexOf(":");
  return colon === -1 ? name : name.slice(colon + 1);
}

/** Every child element with this local name (all children without one). */
export function childElements(element: XmlElement, name?: string): XmlElement[] {
  return name === undefined
    ? element.children
    : element.children.filter((c) => localName(c.name) === name);
}

export function firstChild(element: XmlElement, name: string): XmlElement | undefined {
  return element.children.find((c) => localName(c.name) === name);
}

/** The text of the first child with this local name, exactly as written; undefined when absent. */
export function childText(element: XmlElement, name: string): string | undefined {
  return firstChild(element, name)?.text;
}
