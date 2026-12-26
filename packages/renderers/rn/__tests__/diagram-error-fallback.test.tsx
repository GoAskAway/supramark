import { afterEach, expect, mock, test } from 'bun:test';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { SupramarkRootNode } from '@supramark/core';
import type { DiagramRenderResult } from '@supramark/engines';
import './support/mock-react-native';
import { engineState } from './support/mock-renderer';

const { Text } = await import('react-native');
const { Supramark } = await import('../src/Supramark');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let tree: ReactTestRenderer;
afterEach(async () => {
  await act(async () => tree.unmount());
  engineState.pendingResolve = null;
});

const error = { code: 'render_timeout', message: 'Timed out', details: 'after 5s' } as const;
const failure: DiagramRenderResult = {
  id: 'bad',
  engine: 'mermaid',
  success: false,
  format: 'error',
  payload: 'diagnostic',
  error,
};
const success: DiagramRenderResult = {
  id: 'good',
  engine: 'mermaid',
  success: true,
  format: 'svg',
  payload: '<svg viewBox="0 0 10 10"/>',
};

function documentWith(engine: string, code: string): SupramarkRootNode {
  return {
    type: 'root',
    children: [
      { type: 'paragraph', children: [{ type: 'text', value: 'Before' }] },
      { type: 'diagram', engine, code, fence_closed: true },
      { type: 'paragraph', children: [{ type: 'text', value: 'After' }] },
    ],
  };
}

async function resolveRender(result: DiagramRenderResult) {
  const resolve = engineState.pendingResolve;
  if (!resolve) throw new Error('Expected a pending diagram');
  engineState.pendingResolve = null;
  await act(async () => resolve(result));
}

test.each(['plantuml', 'mermaid', 'd2'])('replaces only the failed %s block', async engine => {
  const source = '  original\nsource  ';
  const fallback = mock(() => <Text>Try again</Text>);
  const documentFallback = mock(() => <Text>Document failed</Text>);
  const render = (ast: SupramarkRootNode) => (
    <Supramark
      markdown=""
      ast={ast}
      diagramErrorFallback={fallback}
      errorFallback={documentFallback}
    />
  );
  const initial: SupramarkRootNode = {
    type: 'root',
    children: [{ type: 'diagram', engine: 'mermaid', code: 'graph TD; A-->B', fence_closed: true }],
  };
  await act(async () => {
    tree = create(render(initial));
  });
  await resolveRender(success);
  const mixed = (code: string): SupramarkRootNode => ({
    type: 'root',
    children: [...initial.children, ...documentWith(engine, code).children],
  });
  await act(async () => tree.update(render(mixed(source))));
  await resolveRender({ ...failure, engine });

  expect(fallback).toHaveBeenCalledWith({ engine, source, error });
  const output = JSON.stringify(tree.toJSON());
  expect(output).toContain('Try again');
  expect(output).toContain('Before');
  expect(output).toContain('After');
  expect(output).not.toContain('supramark-diagram-error');
  expect(tree.root.findAllByProps({ testID: 'supramark-diagram-svg' })).toHaveLength(1);
  expect(documentFallback).not.toHaveBeenCalled();

  await act(async () => tree.update(render(mixed('corrected'))));
  await resolveRender({ ...success, engine });
  expect(fallback).not.toHaveBeenCalledWith({ engine, source: 'corrected', error });
  expect(JSON.stringify(tree.toJSON())).not.toContain('Try again');
  expect(tree.root.findAllByProps({ testID: 'supramark-diagram-svg' })).toHaveLength(2);
});

test('keeps the default diagnostic when no fallback is supplied', async () => {
  await act(async () => {
    tree = create(<Supramark markdown="" ast={documentWith('mermaid', 'broken')} />);
  });
  await resolveRender(failure);
  expect(JSON.stringify(tree.toJSON())).toContain('Timed out: after 5s');
});

test.each([
  { result: { ...failure, error: undefined }, message: failure.payload },
  { result: { ...success, payload: '__parse_error__' }, message: 'SVG parsing failed: bad xml' },
])('reports unstructured failures as render_error: $message', async ({ result, message }) => {
  const fallback = mock(() => null);
  await act(async () => {
    tree = create(
      <Supramark
        markdown=""
        ast={documentWith('mermaid', 'broken')}
        diagramErrorFallback={fallback}
      />
    );
  });
  await resolveRender(result);
  expect(fallback).toHaveBeenCalledWith({
    engine: 'mermaid',
    source: 'broken',
    error: { code: 'render_error', message },
  });
  expect(JSON.stringify(tree.toJSON())).not.toContain('supramark-diagram-error');
});
