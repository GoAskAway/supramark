import { expect, test } from 'bun:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { SupramarkRootNode } from '@supramark/core';
import { mockAccessibility } from './support/mock-react-native';
import { engineState } from './support/mock-renderer';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const { Text } = await import('react-native');
const { Supramark, createSupramarkViewport } = await import('../src');

const ast = {
  type: 'root',
  ast_version: 2,
  diagnostics: [],
  children: [{ type: 'diagram', engine: 'mermaid', code: 'graph TD;A-->B', fence_closed: true }],
} as SupramarkRootNode;

async function render(y: number, fixed = false, pending?: Array<() => void>, root = ast) {
  const viewport = createSupramarkViewport();
  const props = {
    markdown: '',
    ast: root,
    config: { features: [], diagram: fixed ? { height: 80 } : {} },
  };
  let tree!: ReactTestRenderer;
  let measures = 0;
  await act(async () => {
    tree = create(<Supramark {...props} viewport={viewport} />, {
      createNodeMock: () => ({
        measureLayout: (
          _parent: unknown,
          ok: (x: number, y: number, width: number, height: number) => void,
          fail: () => void
        ) => {
          measures++;
          const position = y;
          const deliver = () => (Number.isNaN(position) ? fail() : ok(0, position, 200, 80));
          if (pending) pending.push(deliver);
          else deliver();
        },
      }),
    });
  });
  await finishDiagram();
  return {
    tree,
    viewport,
    props,
    move: (next: number) => {
      y = next;
    },
    measures: () => measures,
    svg: () => tree.root.findAllByType('SvgAst').length,
    box: () => tree.root.findByProps({ testID: 'supramark-diagram-svg' }),
  };
}

test('reserve the same box, prefetch from above and stop measuring on scroll', async () => {
  const { tree, viewport, svg, box, measures } = await render(1000);
  const style = box().props.style;
  expect(svg()).toBe(0);
  const count = measures();
  await act(async () => viewport.update({ top: 0, bottom: 400 }));
  expect(svg()).toBe(0);
  await act(async () => viewport.update({ top: 200, bottom: 600 }));
  expect(svg()).toBe(1);
  expect(box().props.style).toEqual(style);
  await act(async () => viewport.update({ top: 2000, bottom: 2400 }));
  expect(svg()).toBe(1);
  expect(measures()).toBe(count);
  await act(async () => tree.unmount());
});

test('prefetch from below with a fixed height', async () => {
  const { tree, viewport, svg } = await render(20, true);
  await act(async () => viewport.update({ top: 501, bottom: 901 }));
  expect(svg()).toBe(0);
  await act(async () => viewport.update({ top: 500, bottom: 900 }));
  expect(svg()).toBe(1);
  await act(async () => tree.unmount());
});

test('missing viewport and failed measurement both render eagerly', async () => {
  const { tree, svg, props } = await render(900);
  await act(async () => tree.update(<Supramark {...props} />));
  expect(svg()).toBe(1);
  await act(async () => tree.unmount());
  const failed = await render(NaN);
  expect(failed.svg()).toBe(1);
  await act(async () => failed.tree.unmount());
});

test('reject invalid coordinates', () => {
  const viewport = createSupramarkViewport();
  expect(() => viewport.update({ top: 5, bottom: 3 })).toThrow();
  expect(() => viewport.update({ top: 0, bottom: Infinity })).toThrow();
});

test('an ancestor layout change can bring a pending diagram into view', async () => {
  const { tree, viewport, move, svg } = await render(1400);
  await act(async () => viewport.update({ top: 0, bottom: 400 }));
  expect(svg()).toBe(0);
  move(500);
  const root = tree.root.findByProps({ collapsable: false });
  await act(async () => root.props.onLayout());
  expect(svg()).toBe(1);
  await act(async () => tree.unmount());
});

test('screen readers can reach diagrams outside the viewport', async () => {
  const { tree, svg } = await render(3000);
  expect(svg()).toBe(0);
  await act(async () => mockAccessibility.setEnabled(true));
  expect(svg()).toBe(1);
  await act(async () => tree.unmount());
  expect(mockAccessibility.listeners.size).toBe(0);
});

test('replay initial coordinates, skip duplicates and unsubscribe', () => {
  const viewport = createSupramarkViewport();
  viewport.update({ top: -50, bottom: 400 });
  const tops: number[] = [];
  const stop = viewport.subscribe(({ top }) => tops.push(top));
  viewport.update({ top: -50, bottom: 400 });
  viewport.update({ top: 1, bottom: 451 });
  stop();
  viewport.update({ top: 40, bottom: 490 });
  expect(tops).toEqual([-50, 1]);
});

test('streaming and engine errors stay visible before the first viewport update', async () => {
  const viewport = createSupramarkViewport();
  const open = { ...ast, children: [{ ...ast.children[0], fence_closed: false }] };
  const props = { markdown: '', viewport };
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<Supramark {...props} ast={open} sourceState="streaming" />);
  });
  expect(tree.root.findAllByProps({ testID: 'supramark-diagram-receiving' })).toHaveLength(1);
  await act(async () => tree.update(<Supramark {...props} ast={ast} sourceState="complete" />));
  await act(async () => {
    engineState.pendingResolve!({
      success: false,
      engine: 'mermaid',
      id: 'failure',
      format: 'error',
      payload: 'Invalid graph',
    });
  });
  expect(tree.root.findAllByProps({ testID: 'supramark-diagram-error' })).toHaveLength(1);
  await act(async () =>
    tree.update(
      <Supramark
        {...props}
        ast={ast}
        sourceState="complete"
        diagramErrorFallback={() => <Text testID="custom-error">Retry diagram</Text>}
      />
    )
  );
  expect(tree.root.findAllByProps({ testID: 'custom-error' })).toHaveLength(1);
  await act(async () => tree.unmount());
});

test('resizing the viewport reveals the diagram after a theme change', async () => {
  const { tree, props, viewport, svg } = await render(1000);
  await act(async () => viewport.update({ top: 0, bottom: 400 }));
  await act(async () => tree.update(<Supramark {...props} viewport={viewport} theme="dark" />));
  expect(svg()).toBe(0);
  await act(async () => viewport.update({ top: 0, bottom: 550 }));
  expect(svg()).toBe(1);
  await act(async () => tree.unmount());
});

test('late native layout callbacks cannot override the latest position', async () => {
  const pending: Array<() => void> = [];
  const { tree, viewport, move, svg } = await render(100, false, pending);
  await act(async () => viewport.update({ top: 0, bottom: 400 }));
  move(1400);
  await act(async () => tree.root.findByProps({ collapsable: false }).props.onLayout());
  expect(pending.length).toBeGreaterThanOrEqual(2);
  await act(async () => {
    for (const deliver of pending.reverse()) deliver();
  });
  expect(svg()).toBe(0);
  await act(async () => viewport.update({ top: 1100, bottom: 1500 }));
  expect(svg()).toBe(1);
  await act(async () => tree.unmount());
});

async function finishDiagram() {
  await act(async () => {
    engineState.pendingResolve!({
      success: true,
      engine: 'mermaid',
      id: 'demo',
      format: 'svg',
      payload: '<svg viewBox="0 0 200 80"></svg>',
    });
  });
}

function quotedDiagram(before: string, after: string): SupramarkRootNode {
  const paragraph = (value: string) => ({
    type: 'paragraph' as const,
    children: [{ type: 'text' as const, value }],
  });
  return {
    ...ast,
    children: [paragraph(before), { type: 'blockquote', children: ast.children }, paragraph(after)],
  };
}

for (const change of ['content', 'styles']) {
  test(`remeasure a nested diagram on ${change} changes without layout events`, async () => {
    const long = 'line\n'.repeat(60);
    const root = quotedDiagram(change === 'content' ? long : 'short', 'short');
    const { tree, viewport, props, svg, move } = await render(1214, false, undefined, root);
    try {
      if (change === 'styles') {
        const styles = { blockquote: { marginTop: 1180, marginBottom: 0 } };
        await act(async () =>
          tree.update(<Supramark {...props} viewport={viewport} styles={styles} />)
        );
      }
      await act(async () => viewport.update({ top: 0, bottom: 400 }));
      expect(svg()).toBe(0);
      move(34);
      const update =
        change === 'content'
          ? { ast: quotedDiagram('short', long) }
          : { styles: { blockquote: { marginTop: 0, marginBottom: 1180 } } };
      await act(async () => tree.update(<Supramark {...props} {...update} viewport={viewport} />));
      expect(svg()).toBe(1);
    } finally {
      await act(async () => tree.unmount());
    }
  });
}

for (const streaming of [false, true]) {
  test(`a ${streaming ? 'streamed' : 'complete'} replacement stays deferred while offscreen`, async () => {
    const { tree, viewport, props, svg } = await render(100);
    const replacement = (closed: boolean) => ({
      ...ast,
      children: [{ ...ast.children[0], code: 'graph TD;B-->C', fence_closed: closed }],
    });
    try {
      await act(async () => viewport.update({ top: 0, bottom: 400 }));
      expect(svg()).toBe(1);
      await act(async () => viewport.update({ top: 1500, bottom: 1900 }));
      if (streaming) {
        await act(async () =>
          tree.update(
            <Supramark
              {...props}
              viewport={viewport}
              ast={replacement(false)}
              sourceState="streaming"
            />
          )
        );
        expect(svg()).toBe(0);
      }
      await act(async () =>
        tree.update(<Supramark {...props} viewport={viewport} ast={replacement(true)} />)
      );
      await finishDiagram();
      expect(svg()).toBe(0);
      await act(async () => viewport.update({ top: 0, bottom: 400 }));
      expect(svg()).toBe(1);
    } finally {
      await act(async () => tree.unmount());
    }
  });
}

test('returning to the original graph after an offscreen replacement starts a new visit', async () => {
  const { tree, viewport, props, svg } = await render(100);
  try {
    await act(async () => viewport.update({ top: 0, bottom: 400 }));
    expect(svg()).toBe(1);
    await act(async () => viewport.update({ top: 1500, bottom: 1900 }));
    const next = { ...ast, children: [{ ...ast.children[0], code: 'graph TD;C-->D' }] };
    await act(async () => tree.update(<Supramark {...props} ast={next} viewport={viewport} />));
    await finishDiagram();
    expect(svg()).toBe(0);
    await act(async () => tree.update(<Supramark {...props} viewport={viewport} />));
    await finishDiagram();
    expect(svg()).toBe(0);
  } finally {
    await act(async () => tree.unmount());
  }
});
