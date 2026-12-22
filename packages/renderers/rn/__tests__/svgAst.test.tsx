import { describe, expect, test } from 'bun:test';
import './support/mock-react-native';

const { parseDecodedSvg, decodeSvgTextEntities } = await import('../src/svgAst');

describe('decodeSvgTextEntities', () => {
  test('decodes the references the SVG emitters produce', () => {
    expect(decodeSvgTextEntities('i&lt;n')).toBe('i<n');
    expect(decodeSvgTextEntities('a &amp; b &gt; c')).toBe('a & b > c');
    expect(decodeSvgTextEntities('&quot;q&quot; &apos;a&apos; &#39;b&#39;')).toBe('"q" \'a\' \'b\'');
    expect(decodeSvgTextEntities('&nbsp;')).toBe(' ');
    expect(decodeSvgTextEntities('caf&#233;&#160;&#171;service&#187;')).toBe('café\u00a0«service»');
  });

  test('decodes every reference in one run', () => {
    expect(decodeSvgTextEntities('&lt;a&gt; &amp; &lt;b&gt;')).toBe('<a> & <b>');
  });

  test('decodes hexadecimal references and supplementary characters', () => {
    expect(decodeSvgTextEntities('&#x7528;&#x6237; &#x3C; &#x1f600; &#128512;')).toBe(
      '\u7528\u6237 < 😀 😀'
    );
  });

  test('decodes only once even when the result looks like a reference', () => {
    expect(decodeSvgTextEntities('&amp;#29992; &amp;#x7528; &#38;lt;')).toBe(
      '&#29992; &#x7528; &lt;'
    );
  });

  test('preserves unknown, malformed and invalid XML references', () => {
    const input =
      '&unknown; &copy; &#; &#x; &#-1; &#xZZ; &#0; &#31; &#xD800; &#xFFFE; &#1114112; &#65';
    expect(decodeSvgTextEntities(input)).toBe(input);
  });

  test('accepts XML whitespace and valid range boundaries', () => {
    expect(decodeSvgTextEntities('&#09;&#10;&#13;&#xD7FF;&#xE000;&#xFFFD;&#x10FFFF;')).toBe(
      '\t\n\r\uD7FF\uE000\uFFFD\u{10FFFF}'
    );
  });
});

// The mock returns the XML nodes before conversion to React elements.
function parseLabel(input: string) {
  const root = parseDecodedSvg(input) as unknown as {
    children: { children: { children: unknown[] }[] }[];
  };
  return root.children[0].children[0].children;
}

describe('parseDecodedSvg', () => {
  test('ignores a CDATA opener in a comment before a real section', () => {
    expect(parseLabel('<!-- <![CDATA[ -->&#65;<![CDATA[&#66;]]>')).toEqual(['A', '&#66;']);
  });

  test('preserves literal CDATA between identical encoded text runs', () => {
    const runs = parseLabel(
      '&#65;<![CDATA[&#65;]]>&#65;<![CDATA[&#x41;\n&amp; &lt; &amp;#65;]]>&lt;'
    );
    expect(runs).toEqual(['A', '&#65;', 'A', '&#x41;\n&amp; &lt; &amp;#65;', '<']);
  });

  test('decodes the four PlantUML labels from #319 inside a nested text run', () => {
    const runs = parseLabel(
      '&#29992;&#25143; &#31995;&#32479; &#30331;&#24405;&#35831;&#27714; &#30331;&#24405;&#25104;&#21151;'
    );
    expect(runs).toEqual([
      '\u7528\u6237 \u7cfb\u7edf \u767b\u5f55\u8bf7\u6c42 \u767b\u5f55\u6210\u529f',
    ]);
  });

  test('decodes text inside nested label elements', () => {
    const runs = parseLabel('i&lt;n&lt;br/&gt;loop');
    expect(runs).toEqual(['i<n<br/>loop']);
  });

  test('propagates parser failures to the diagram cache factory', () => {
    expect(() => parseDecodedSvg('__parse_error__')).toThrow('bad xml');
  });

  test('rejects documents without a root', () => {
    expect(() => parseDecodedSvg('__no_root__')).toThrow('Missing SVG root');
  });
});
