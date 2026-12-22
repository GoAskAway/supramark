import { parse } from 'react-native-svg';

type XmlAST = Parameters<NonNullable<Parameters<typeof parse>[1]>>[0];

/**
 * Text references the SVG emitters produce. `react-native-svg`'s XML parser
 * copies text runs verbatim — it decodes no entities — so a `&lt;` paints as
 * the literal reference instead of `<`. Its CDATA branch would preserve raw
 * text, but switching the engines to CDATA would change the SVG they emit for
 * every consumer; decoding the AST text children instead leaves the markup
 * untouched and makes `<` an ordinary React text character.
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
  return text.replace(ENTITY_PATTERN, (entity, decimal, hex) => {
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

/** Parse and decode once, before a diagram becomes eligible for caching. */
export function parseDecodedSvg(xml: string) {
  const ast = parse(xml, decodeNode);
  if (!ast) throw new Error('Missing SVG root');
  if (ast.tag !== 'svg') throw new Error(`Expected <svg> root, got <${ast.tag}>`);
  return ast;
}
