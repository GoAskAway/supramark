import { parse } from 'react-native-svg';

type XmlAST = Parameters<NonNullable<Parameters<typeof parse>[1]>>[0];

/**
 * Text references the SVG emitters produce. `react-native-svg`'s XML parser
 * copies text runs verbatim — it decodes no entities — so a `&lt;` paints as
 * the literal reference instead of `<`. Decoding AST text children keeps
 * decoded characters out of the markup parser.
 */
const TEXT_ENTITIES: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&apos;': "'",
  '&nbsp;': ' ',
};

const ENTITY_PATTERN = /&(?:lt|gt|amp|quot|apos|nbsp|#([0-9]+)|#x([0-9a-fA-F]+));/g;

// XML 1.0 Char excludes surrogates, most controls and U+FFFE/U+FFFF.
function isXmlChar(code: number): boolean {
  return (
    code === 9 ||
    code === 10 ||
    code === 13 ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

/** Decode the references an SVG text run may carry into real characters. */
export function decodeSvgTextEntities(text: string): string {
  return text.replace(ENTITY_PATTERN, (entity, decimal?: string, hex?: string) => {
    if (decimal === undefined && hex === undefined) return TEXT_ENTITIES[entity] ?? entity;
    const code = hex === undefined ? Number(decimal) : parseInt(hex, 16);
    return isXmlChar(code) ? String.fromCodePoint(code) : entity;
  });
}

/** Decode every text run in the subtree, leaving the element nodes intact. */
function decodeNode(node: XmlAST): XmlAST {
  return {
    ...node,
    children: node.children.map(child =>
      typeof child === 'string' ? decodeSvgTextEntities(child) : decodeNode(child)
    ),
  };
}

// The parser drops CDATA boundaries. Escape its literal ampersands once so
// the single AST decoding pass restores them. Skip markers inside comments
// and processing instructions, leaving malformed input to the XML parser.
function protectCdata(xml: string): string {
  if (!xml.includes('<![CDATA[')) return xml;

  const starts = /<!--|<\?|<!\[CDATA\[/g;
  const ends: Record<string, string> = { '<!--': '-->', '<?': '?>', '<![CDATA[': ']]>' };
  let result = '';
  let cursor = 0;
  let match;
  while ((match = starts.exec(xml))) {
    const end = ends[match[0]];
    const index = xml.indexOf(end, starts.lastIndex);
    if (index < 0) break;
    if (match[0] === '<![CDATA[') {
      result += xml.slice(cursor, starts.lastIndex);
      result += xml.slice(starts.lastIndex, index).replace(/&/g, '&amp;');
      cursor = index;
    }
    starts.lastIndex = index + end.length;
  }
  return result + xml.slice(cursor);
}

/** Parse and decode once, before a diagram becomes eligible for caching. */
export function parseDecodedSvg(xml: string) {
  const ast = parse(protectCdata(xml), decodeNode);
  if (!ast) throw new Error('Missing SVG root');
  if (ast.tag !== 'svg') throw new Error(`Expected <svg> root, got <${ast.tag}>`);
  return ast;
}
