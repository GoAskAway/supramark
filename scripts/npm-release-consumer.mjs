import { semver } from 'bun';
// Copied into the clean npm consumer by npm-release.ts. Only native host views
// are mocked. All Supramark imports must resolve from the installed tarballs.
import { expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import React from 'react';
import { act, create } from 'react-test-renderer';
import './mock-react-native.ts';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
mock.module('react-native-markdown-display', () => ({ default: 'Markdown' }));
const { parse } = await import('@goaskaway/supramark-core');
const { Supramark } = await import('@goaskaway/supramark-rn');
const { createReactNativeDiagramEngine } = await import('@goaskaway/supramark-engines/rn');

async function render(markdown, props = {}) {
  const ast = await parse(markdown);
  let tree;
  await act(async () => {
    tree = create(React.createElement(Supramark, { ast, ...props }));
  });
  return tree;
}

test('installed card renderers work without host registration', async () => {
  const videoPress = mock(() => {});
  const htmlPress = mock(() => {});
  const tree = await render(
    [
      ':::video\n{"src":"https://example.org/movie.mp4","title":"Movie"}\n:::',
      ':::weather yaml\nlocation: Paris\n:::',
      ':::vison\n{"type":"text","props":{"text":"Vison body"}}\n:::',
      ':::map\ncenter: [10, 20]\nmarker:\n  lat: 35.55\n  lng: -117.22\n:::',
      ':::html\n<p>Hello</p>\n:::',
      ':::note\nAdmonition body\n:::',
    ].join('\n\n'),
    { onVideoPress: videoPress, onOpenHtmlPage: htmlPress }
  );
  await act(async () => {
    await import('@goaskaway/vison-rn');
  });
  const text = tree.root
    .findAllByType('Text')
    .flatMap(node => node.props.children)
    .join('');
  for (const label of ['Paris', 'Vison body', '35.55, -117.22', 'Admonition body']) {
    expect(text).toContain(label);
  }
  tree.root.findByProps({ accessibilityLabel: 'Play video: Movie' }).props.onPress();
  expect(videoPress.mock.calls[0][0].src).toBe('https://example.org/movie.mp4');
  tree.root.findByType('TouchableOpacity').props.onPress();
  expect(htmlPress.mock.calls[0][0].data.html).toContain('<p>Hello</p>');
  await act(async () => tree.unmount());
});

test('installed Markdown and RN renderer preserve common document features', async () => {
  const tree = await render(
    [
      '# Heading',
      '- [x] Task',
      '| Column |\n| --- |\n| Value |',
      ':smile:',
      'Term\n: Definition',
      'Note[^1]\n\n[^1]: Footnote',
      '~~~js\nlet x = 1\n~~~',
      '![Alt](https://example.org/image.png)',
    ].join('\n\n')
  );
  const output = JSON.stringify(tree.toJSON());
  for (const label of [
    'Heading',
    'Task',
    'Column',
    'Value',
    '😄',
    'Definition',
    'Footnote',
    'let x = 1',
    'image.png',
  ]) {
    expect(output).toContain(label);
  }
  await act(async () => tree.unmount());
});

test('installed diagram fences route to the expected engines and JS engines emit SVG', async () => {
  const engine = createReactNativeDiagramEngine();
  for (const name of [
    'dot',
    'graphviz',
    'mermaid',
    'd2',
    'plantuml',
    'echarts',
    'vega',
    'vega-lite',
  ]) {
    const ast = await parse('~~~' + name + '\nx\n~~~');
    expect(ast.children[0]).toMatchObject({ type: 'diagram', engine: name });
  }
  for (const [name, code] of [
    ['math', 'x^2'],
    ['echarts', '{"xAxis":{},"yAxis":{},"series":[{"type":"line","data":[1,2]}]}'],
    ['vega-lite', '{"mark":"bar","data":{"values":[{"x":1}]}}'],
    ['vega', '{"width":60,"height":40,"marks":[]}'],
  ]) {
    const result = await engine.render({ engine: name, code });
    expect(result.payload).toContain('<svg');
  }
});

test('installed RN peers distinguish base support from native diagram requirements', () => {
  for (const name of [
    'supramark-rn',
    'supramark-rn-selection',
    'vison-rn',
    'supramark-feature-video',
    'supramark-feature-card-vison',
    'graphviz-anywhere-rn',
    'supramark-d2-native-rn',
    'supramark-mermaid-native-rn',
    'supramark-plantuml-native-rn',
  ]) {
    const manifest = JSON.parse(
      readFileSync(`node_modules/@goaskaway/${name}/package.json`, 'utf8')
    );
    const range = manifest.peerDependencies['react-native'];
    expect(semver.satisfies('0.81.5', range)).toBe(true);
    expect(semver.satisfies('0.79.6', range)).toBe(!name.endsWith('-native-rn'));
  }
});
