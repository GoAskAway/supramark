import { expect, it } from 'bun:test';
import React from 'react';
import type { SupramarkRootNode } from '@supramark/core';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import './support/mock-react-native';
import { engineState } from './support/mock-renderer';

const { Platform, StyleSheet } = await import('react-native');
const { Supramark } = await import('../src/Supramark');
const { parse } =
  (await import('../../../../crates/supramark-markdown/packages/web/dist/node.js')) as {
    parse(source: string): SupramarkRootNode;
  };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

async function renderMath(
  markdown: string | SupramarkRootNode,
  viewBox: string,
  selection: boolean | undefined,
  styles?: React.ComponentProps<typeof Supramark>['styles'],
  theme?: React.ComponentProps<typeof Supramark>['theme']
) {
  const ast = typeof markdown === 'string' ? await parse(markdown) : markdown;
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      <Supramark
        ast={ast}
        styles={styles}
        theme={theme}
        selection={selection === undefined ? undefined : { enabled: selection }}
      />
    );
  });
  await act(async () => {
    engineState.pendingResolve?.({
      success: true,
      format: 'svg',
      payload: viewBox.startsWith('<svg') ? viewBox : `<svg viewBox="${viewBox}"/>`,
    });
  });
  return tree;
}

for (const selection of [false, true]) {
  it(`aligns macOS math to the baseline with selection=${selection}`, async () => {
    const previous = Platform.OS;
    Object.assign(Platform, { OS: 'macos' });
    try {
      const tree = await renderMath('Plain\n\nCompare $x$ here', '0 -750 1920 1000', selection);
      const svg = tree.root.findByType('SvgXml');
      expect(svg.props.width).toBe(27);
      expect(svg.props.height).toBe(14);
      expect(svg.parent?.props.collapsable).toBe(false);
      expect(svg.parent?.props.style.height).toBe(11);
      const texts = tree.root.findAllByType('Text');
      expect(StyleSheet.flatten(texts[0].props.style).lineHeight).toBe(20);
      await act(() => tree.unmount());

      const list = await renderMath('1. Bound $x$ here', '0 -1500 2000 2000', selection);
      const equation = list.root.findByType('SvgXml');
      expect(equation.props.width).toBe(28);
      expect(equation.props.height).toBe(28);
      const line = list.root.findAllByType('Text').at(-1)!;
      expect(StyleSheet.flatten(line.props.style).lineHeight).toBeGreaterThan(30);
      await act(() => list.unmount());
    } finally {
      Object.assign(Platform, { OS: previous });
    }
  });
}

for (const platform of ['android', 'windows', 'ios']) {
  it(`sizes inline MathJax at body em and fits nested lists on ${platform} (#345)`, async () => {
    const { renderMathJaxSvg } = await import('@supramark/engines');
    const { SelectableInlineObject } = await import('@supramark/rn-selection');
    const previous = Platform.OS;
    Object.assign(Platform, { OS: platform });
    try {
      for (const [tex, fullWidth, fullHeight] of [
        [String.raw`1,200,000 \div 1.13 \times 13\% \approx 138,053.10`, 232, 14],
        [String.raw`138,053.10 - 85,456.67 = \mathbf{52,596.43}`, 229, 13],
      ] as const) {
        const payload = await renderMathJaxSvg(tex, { displayMode: false });
        for (const selection of [undefined, false, true]) {
          const tree = await renderMath(`- Tax\n  - Total = $${tex}$ units.`, payload, selection);
          const svg = () => tree.root.findByType('SvgXml');
          const text = tree.root.findAllByType('Text').find(t => t.findAllByType('SvgXml').length)!;
          const resize = (width: number) =>
            act(() => {
              text.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height: 60 } } });
            });
          const calls = engineState.renderCalls;
          expect(svg().props.width).toBe(fullWidth);
          expect(svg().props.height).toBe(fullHeight);
          await resize(160);
          expect(svg().props.width).toBe(160);
          expect(svg().props.height).toBeGreaterThan(0);
          expect(svg().props.height).toBeLessThan(fullHeight);
          expect(tree.root.findAllByType(SelectableInlineObject)).toHaveLength(
            selection === undefined ? 0 : 1
          );
          expect(text.children).toContain(' units.');
          await resize(400);
          expect(svg().props.width).toBe(fullWidth);
          expect(engineState.renderCalls).toBe(calls);
          await act(() => tree.unmount());
        }
      }
    } finally {
      Object.assign(Platform, { OS: previous });
    }
  });
}

it('uses the containing foreground for currentColor on macOS (#346)', async () => {
  await withMacMath(async () => {
    const { renderMathJaxSvg } = await import('@supramark/engines');
    const payload = await renderMathJaxSvg(String.raw`50,943.40 + 34,513.27 = \mathbf{85,456.67}`);
    for (const [theme, color, expected] of [
      ['light', undefined, '#000000'],
      ['dark', undefined, '#e0e0e0'],
      ['dark', '#1188aa', '#1188aa'],
    ] as const) {
      const tree = await renderMath(
        '- Total $x$',
        payload,
        true,
        color ? { paragraph: { color } } : undefined,
        theme
      );
      const svg = tree.root.findByType('SvgXml');
      expect(svg.props.xml).toContain('fill="currentColor"');
      expect(svg.props.color).toBe(expected);
      await act(() => tree.unmount());
    }
  });
});

it('inherits nested typography and accounts for paragraph padding', async () => {
  const tree = await renderMath('**Total *$x$***', '0 -700 4000 1000', undefined, {
    paragraph: { paddingHorizontal: 8, color: '#abc' },
    strong: { fontSize: 18, color: '#456' },
  });
  const svg = tree.root.findByType('SvgXml');
  expect(svg.props.color).toBe('#456');
  expect(svg.props.width).toBe(72);
  await act(() =>
    tree.root.findAllByType('Text')[0].props.onLayout({ nativeEvent: { layout: { width: 64 } } })
  );
  expect(svg.props.width).toBe(48);
  await act(() => tree.unmount());
});

it('uses the containing font and releases space when the tallest formula unmounts', async () => {
  const { useInlineMathLine, MathLine } = await import('../src/inlineMathLayout');
  const { Text } = await import('react-native');
  const previous = Platform.OS;
  Object.assign(Platform, { OS: 'macos' });
  const node = (await parse('**Compare $x$ and $y$**')).children[0];
  function Formula({ height }: { height: number }) {
    const line = React.useContext(MathLine)!;
    React.useLayoutEffect(() => line.measure(height), [line, height]);
    return String(line.fontSize);
  }
  function Paragraph({ tall }: { tall: boolean }) {
    const line = useInlineMathLine(
      node,
      { fontSize: 18, lineHeight: 32 },
      <>
        <Formula height={24} />
        {tall && <Formula height={48} />}
      </>
    );
    return <Text style={line.style}>{line.children}</Text>;
  }
  let tree!: ReactTestRenderer;
  try {
    await act(() => {
      tree = create(<Paragraph tall />);
    });
    const height = () => StyleSheet.flatten(tree.root.findByType('Text').props.style).lineHeight;
    expect(height()).toBe(48);
    expect(tree.root.findAllByType(Formula)[0].children).toEqual(['18']);
    await act(() => tree.update(<Paragraph tall={false} />));
    expect(height()).toBe(32);
    await act(() => tree.unmount());
  } finally {
    Object.assign(Platform, { OS: previous });
  }
});

it('fits a wrapped superscript and a fraction inside their macOS line fragments', async () => {
  const { macMathLayout } = await import('../src/inlineMathLayout');
  const { getSvgViewBoxSize } = await import('@supramark/engines');
  // MathJax viewBoxes and TextKit baselines measured at the default 14 pt.
  for (const [box, expectedHeight, baseline] of [
    ['0 -893.3 7870.9 1143.3', 25, 18],
    ['0 -864.9 4804.9 1225.5', 27, 19],
  ] as const) {
    const svg = `<svg viewBox="${box}"/>`;
    const layout = macMathLayout(svg, getSvgViewBoxSize(svg)!, 14);
    expect(layout.lineHeight).toBe(expectedHeight);
    const top = baseline - layout.ascent;
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + layout.height).toBeLessThanOrEqual(expectedHeight);
  }
});

it('reserves the full SVG height when a paragraph has no text baseline', async () => {
  const previous = Platform.OS;
  Object.assign(Platform, { OS: 'macos' });
  try {
    const tree = await renderMath('$x$', '0 -893.3 7870.9 1143.3', true);
    const svg = tree.root.findByType('SvgXml');
    const wrapper = svg.parent;
    if (!wrapper) throw new Error('Expected an attachment wrapper around the inline SVG');
    const { height, paddingTop } = wrapper.props.style;
    expect(height - paddingTop).toBe(svg.props.height);
    await act(() => tree.unmount());
  } finally {
    Object.assign(Platform, { OS: previous });
  }
});

it('leaves room for a descender when a wrapped line contains only the attachment', async () => {
  const { macMathLayout } = await import('../src/inlineMathLayout');
  const layout = macMathLayout(
    '<svg viewBox="0 -893.3 7870.9 1143.3"/>',
    { width: 7870.9, height: 1143.3 },
    14
  );
  // Fabric applies half the excess over the default 17 pt system font height.
  const belowBaseline = (layout.lineHeight - 17) / 2;
  expect(belowBaseline).toBeGreaterThanOrEqual(layout.height - layout.ascent);
});

it('keeps the baseline for inline list markers and for parents of nested lists', async () => {
  const previous = Platform.OS;
  Object.assign(Platform, { OS: 'macos' });
  try {
    for (const selection of [undefined, false, true]) {
      for (const source of ['1. $x$', '1. Test $x$\n   - sub']) {
        const tree = await renderMath(source, '0 -750 1920 1000', selection);
        const svg = tree.root.findByType('SvgXml');
        expect(svg.props.height).toBe(14);
        expect(svg.parent?.props.style.height).toBe(11);
        await act(() => tree.unmount());
      }
    }
  } finally {
    Object.assign(Platform, { OS: previous });
  }
});

for (const [name, sibling] of [
  ['footnote', { type: 'footnote_reference', index: 1, identifier: 'a' }],
  ['wiki link', { type: 'wiki_link', target: 'Page' }],
  ['image fallback', { type: 'image', url: 'local.png', alt: 'alt' }],
] as const) {
  it(`aligns a formula next to a rendered ${name}`, async () => {
    await withMacMath(async () => {
      const ast: SupramarkRootNode = {
        type: 'root',
        children: [{ type: 'paragraph', children: [{ type: 'math_inline', value: 'x' }, sibling] }],
      };
      const tree = await renderMath(ast, '0 -750 1920 1000', undefined);
      expect(tree.root.findByType('SvgXml').parent?.props.style.height).toBe(11);
      await act(() => tree.unmount());
    });
  });
}

async function withMacMath(run: () => Promise<void>) {
  const previous = Platform.OS;
  Object.assign(Platform, { OS: 'macos' });
  try {
    await run();
  } finally {
    Object.assign(Platform, { OS: previous });
  }
}

it('reserves a text baseline for a formula-only table cell', async () => {
  await withMacMath(async () => {
    const tree = await renderMath('|a|b|\n|---|---|\n|label|$y$|', '0 -442 490 647', true);
    const svg = tree.root.findByType('SvgXml');
    expect(svg.parent?.props.style.height).toBeGreaterThanOrEqual(17);
    await act(() => tree.unmount());
  });
});

it('inherits the closest inline font size through nested emphasis', async () => {
  await withMacMath(async () => {
    const tree = await renderMath('**bold *$x$* text**', '0 -750 1920 1000', true, {
      strong: { fontSize: 22 },
    });
    expect(tree.root.findByType('SvgXml').props.height).toBe(22);
    await act(() => tree.unmount());
  });
});

it('preserves SVG ink entirely below the baseline', async () => {
  const { macMathLayout } = await import('../src/inlineMathLayout');
  const image = macMathLayout('<svg viewBox="0 25 500 37"/>', { width: 500, height: 37 }, 14);
  expect(image.ascent).toBe(0);
  expect(image.height).toBe(1);
});

it('keeps room below a formula next to an image fallback wrapped as a selection atom', async () => {
  await withMacMath(async () => {
    const tree = await renderMath('$y$![alt](local.png)', '0 -442 490 647', true);
    const style = tree.root.findByType('SvgXml').parent?.props.style;
    expect(style.height).toBe(17);
    expect(style.paddingTop).toBe(7);
    await act(() => tree.unmount());
  });
});
