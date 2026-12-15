import { describe, expect, test } from 'bun:test';
import './support/mock-react-native';

const { parseDecodedSvg, decodeSvgTextEntities } = await import('../src/svgAst');

describe('decodeSvgTextEntities', () => {
  test('decodes the references the SVG emitters produce', () => {
    expect(decodeSvgTextEntities('i&lt;n')).toBe('i<n');
    expect(decodeSvgTextEntities('a &amp; b &gt; c')).toBe('a & b > c');
    expect(decodeSvgTextEntities('&quot;q&quot; &apos;a&apos; &#39;b&#39;')).toBe('"q" \'a\' \'b\'');
    expect(decodeSvgTextEntities('&nbsp;')).toBe(' ');
  });

  test('decodes every reference in one run', () => {
    expect(decodeSvgTextEntities('&lt;a&gt; &amp; &lt;b&gt;')).toBe('<a> & <b>');
  });

  test('leaves references it does not know untouched', () => {
    expect(decodeSvgTextEntities('&unknown; &copy; &#x3C;')).toBe('&unknown; &copy; &#x3C;');
  });
});

describe('parseDecodedSvg', () => {
  test('decodes text inside nested label elements', () => {
    const ast = parseDecodedSvg('i&lt;n&lt;br/&gt;loop');
    // The mock returns the XML nodes before conversion to React elements.
    const root = ast as unknown as { children: { children: { children: unknown[] }[] }[] };
    expect(root.children[0].children[0].children).toEqual(['i<n<br/>loop']);
  });

  test('propagates parser failures to the diagram cache factory', () => {
    expect(() => parseDecodedSvg('__parse_error__')).toThrow('bad xml');
  });

  test('rejects documents without a root', () => {
    expect(() => parseDecodedSvg('__no_root__')).toThrow('Missing SVG root');
  });
});
