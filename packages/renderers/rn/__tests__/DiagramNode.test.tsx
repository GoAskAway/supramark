import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import React from 'react';
import { create, act, type ReactTestRenderer } from 'react-test-renderer';
import type { DiagramRenderResult, DiagramRenderService } from '@supramark/engines';
import {
  BUILT_IN_DIAGRAM_ENGINES,
  type SupramarkDiagramNode,
  type SupramarkSourceState,
} from '@supramark/core';

import { mockI18nManager } from './support/mock-react-native';
import './support/mock-renderer';

// react-test-renderer requires explicitly enabling the act environment, otherwise effects won't flush synchronously.
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

// Keep the injected engine independent of the renderer-wide mock used by Supramark.
const engineState = {
  renderCalls: 0,
  lastRequest: undefined as Parameters<DiagramRenderService['render']>[0] | undefined,
  pendingResolve: null as null | ((result: DiagramRenderResult) => void),
};

// Inject a controlled engine through DiagramNode's renderer boundary instead of
// replacing the engines package globally, keeping this test isolated from peers.
const controlledDiagramEngine: DiagramRenderService = {
  render: request => {
    engineState.renderCalls += 1;
    engineState.lastRequest = request;
    return new Promise<DiagramRenderResult>(resolve => {
      engineState.pendingResolve = resolve;
    });
  },
};

// Dynamic import: ensures the mock above takes effect before DiagramNode loads react-native / engines/rn.
const { DiagramNode } = await import('../src/DiagramNode');
const { clearReactNativeRendererCaches } = await import('../src/renderCache');
const { SourceStateContext } = await import('../src/SourceStateContext');

// Enable an existing diagram.defaultCache config to verify that the RN renderer actually consumes the cache policy.
const enabledCacheConfig = {
  defaultCache: {
    enabled: true,
    maxSize: 10,
    ttl: 60_000,
  },
};

function createDiagramNode(
  fenceClosed: boolean,
  engine = 'mermaid',
  code = 'graph TD; A-->B;'
): SupramarkDiagramNode {
  return {
    type: 'diagram',
    engine,
    code,
    fence_closed: fenceClosed,
  };
}

function successfulResult(): DiagramRenderResult {
  return {
    id: 'test',
    engine: 'mermaid',
    success: true,
    format: 'svg',
    payload: '<svg viewBox="0 0 10 10"></svg>',
  };
}

/** A wide diagram (intrinsic 1000×500) so display width is always cap-driven. */
function wideResult(): DiagramRenderResult {
  return {
    id: 'test-wide',
    engine: 'mermaid',
    success: true,
    format: 'svg',
    payload: '<svg viewBox="0 0 1000 500"></svg>',
  };
}

function failedResult(): DiagramRenderResult {
  return {
    id: 'test-error',
    engine: 'mermaid',
    success: false,
    format: 'error',
    payload: 'invalid diagram',
    error: {
      code: 'render_error',
      message: 'Render failed',
    },
  };
}

function normalizationFailureResult(): DiagramRenderResult {
  return {
    id: 'test-normalization-error',
    engine: 'mermaid',
    success: true,
    format: 'svg',
    payload: null as unknown as string,
  };
}

/** A very tall diagram, so the aspect-derived height exceeds the height budget. */
function tallResult(): DiagramRenderResult {
  return {
    id: 'test-tall',
    engine: 'mermaid',
    success: true,
    format: 'svg',
    payload: '<svg viewBox="0 0 100 10000"></svg>',
  };
}

/** An SVG carrying neither a viewBox nor width/height attributes. */
function sizelessResult(): DiagramRenderResult {
  return {
    id: 'test-sizeless',
    engine: 'mermaid',
    success: true,
    format: 'svg',
    payload: '<svg></svg>',
  };
}

// create / update must be wrapped in act so effects flush synchronously; the
// extra microtask wait lets setState inside useEffect complete within the
// act boundary, avoiding act warnings.
async function renderWithState(
  node: SupramarkDiagramNode,
  state: SupramarkSourceState,
  diagramConfig?: React.ComponentProps<typeof DiagramNode>['diagramConfig'],
  globalCache?: React.ComponentProps<typeof DiagramNode>['globalCache']
): Promise<ReactTestRenderer> {
  let renderer: ReactTestRenderer | null = null;
  await act(async () => {
    renderer = create(
      React.createElement(
        SourceStateContext.Provider,
        { value: state },
        React.createElement(DiagramNode, {
          node,
          diagramConfig,
          globalCache,
          diagramEngine: controlledDiagramEngine,
        })
      )
    );
    await Promise.resolve();
  });
  // TS doesn't narrow the type after assignment inside the act callback, so assert it's been assigned here.
  return renderer as unknown as ReactTestRenderer;
}

function hasTestId(renderer: ReactTestRenderer, testID: string): boolean {
  return renderer.root.findAllByProps({ testID }).length > 0;
}

async function updateState(
  renderer: ReactTestRenderer,
  node: SupramarkDiagramNode,
  state: SupramarkSourceState,
  diagramConfig?: React.ComponentProps<typeof DiagramNode>['diagramConfig']
): Promise<void> {
  await act(async () => {
    renderer.update(
      React.createElement(
        SourceStateContext.Provider,
        { value: state },
        React.createElement(DiagramNode, {
          node,
          diagramConfig,
          diagramEngine: controlledDiagramEngine,
        })
      )
    );
    await Promise.resolve();
  });
}

async function unmount(renderer: ReactTestRenderer): Promise<void> {
  await act(async () => {
    renderer.unmount();
  });
}

async function resolveEngine(result: DiagramRenderResult): Promise<void> {
  await act(async () => {
    engineState.pendingResolve?.(result);
    await Promise.resolve();
  });
}

describe('DiagramNode streaming defer/render', () => {
  beforeEach(() => {
    clearReactNativeRendererCaches();
    engineState.renderCalls = 0;
    engineState.lastRequest = undefined;
    engineState.pendingResolve = null;
  });

  afterEach(() => {
    engineState.pendingResolve = null;
  });

  test('keeps an open streamed fence in the receiving state without invoking the engine', async () => {
    const renderer = await renderWithState(createDiagramNode(false), 'streaming');
    expect(hasTestId(renderer, 'supramark-diagram-receiving')).toBe(true);
    expect(engineState.renderCalls).toBe(0);
    await unmount(renderer);
  });

  test('renders an explicitly closed fence immediately even while streaming', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'streaming');
    expect(engineState.renderCalls).toBe(1);
    expect(hasTestId(renderer, 'supramark-diagram-rendering')).toBe(true);

    await resolveEngine(successfulResult());

    expect(hasTestId(renderer, 'supramark-diagram-svg')).toBe(true);
    await unmount(renderer);
  });

  test('transitions from receiving to rendering to svg when the source completes', async () => {
    const node = createDiagramNode(false);
    const renderer = await renderWithState(node, 'streaming');
    expect(hasTestId(renderer, 'supramark-diagram-receiving')).toBe(true);
    expect(engineState.renderCalls).toBe(0);

    await updateState(renderer, node, 'complete');
    expect(engineState.renderCalls).toBe(1);
    expect(hasTestId(renderer, 'supramark-diagram-rendering')).toBe(true);

    await resolveEngine(successfulResult());
    expect(hasTestId(renderer, 'supramark-diagram-svg')).toBe(true);
    await unmount(renderer);
  });

  test('restores a completed svg synchronously after remount without invoking the engine again', async () => {
    const node = createDiagramNode(true);
    const firstRenderer = await renderWithState(node, 'complete', enabledCacheConfig);
    expect(engineState.renderCalls).toBe(1);

    await resolveEngine(successfulResult());
    expect(hasTestId(firstRenderer, 'supramark-diagram-svg')).toBe(true);
    await unmount(firstRenderer);

    const secondRenderer = await renderWithState(node, 'complete', {
      defaultCache: {
        enabled: true,
        maxSize: 10,
        ttl: 60_000,
      },
    });
    expect(engineState.renderCalls).toBe(1);
    expect(hasTestId(secondRenderer, 'supramark-diagram-svg')).toBe(true);
    expect(hasTestId(secondRenderer, 'supramark-diagram-rendering')).toBe(false);
    await unmount(secondRenderer);
  });

  test('uses the global cache option when no diagram cache policy is configured', async () => {
    const node = createDiagramNode(true);
    const firstRenderer = await renderWithState(node, 'complete', undefined, true);
    expect(engineState.renderCalls).toBe(1);

    await resolveEngine(successfulResult());
    await unmount(firstRenderer);

    const secondRenderer = await renderWithState(node, 'complete', undefined, true);
    expect(engineState.renderCalls).toBe(1);
    expect(hasTestId(secondRenderer, 'supramark-diagram-svg')).toBe(true);
    expect(hasTestId(secondRenderer, 'supramark-diagram-rendering')).toBe(false);
    await unmount(secondRenderer);
  });

  test('does not retain svg results when the configured cache is disabled', async () => {
    const node = createDiagramNode(true);
    const disabledCacheConfig = {
      defaultCache: {
        enabled: false,
      },
    };
    const firstRenderer = await renderWithState(node, 'complete', disabledCacheConfig, true);
    await resolveEngine(successfulResult());
    await unmount(firstRenderer);

    const secondRenderer = await renderWithState(node, 'complete', disabledCacheConfig, true);
    expect(engineState.renderCalls).toBe(2);
    expect(hasTestId(secondRenderer, 'supramark-diagram-rendering')).toBe(true);
    await unmount(secondRenderer);
  });

  test('lets an engine-level cache override disable the diagram default', async () => {
    const node = createDiagramNode(true);
    const engineOverrideConfig = {
      defaultCache: {
        enabled: true,
        maxSize: 10,
      },
      engines: {
        mermaid: {
          cache: {
            enabled: false,
          },
        },
      },
    };
    const firstRenderer = await renderWithState(node, 'complete', engineOverrideConfig);
    await resolveEngine(successfulResult());
    await unmount(firstRenderer);

    const secondRenderer = await renderWithState(node, 'complete', engineOverrideConfig);
    expect(engineState.renderCalls).toBe(2);
    await unmount(secondRenderer);
  });

  test('does not cache a failed diagram result', async () => {
    const node = createDiagramNode(true);
    const firstRenderer = await renderWithState(node, 'complete', enabledCacheConfig);
    await resolveEngine(failedResult());
    expect(hasTestId(firstRenderer, 'supramark-diagram-error')).toBe(true);
    await unmount(firstRenderer);

    const secondRenderer = await renderWithState(node, 'complete', enabledCacheConfig);
    expect(engineState.renderCalls).toBe(2);
    expect(hasTestId(secondRenderer, 'supramark-diagram-rendering')).toBe(true);
    await unmount(secondRenderer);
  });

  test('rejects an empty SVG before caching it or waiting indefinitely', async () => {
    const node = createDiagramNode(true, 'dot');
    const renderer = await renderWithState(node, 'complete', enabledCacheConfig);
    await resolveEngine({ ...successfulResult(), payload: '<!-- no diagram -->' });
    expect(hasTestId(renderer, 'supramark-diagram-error')).toBe(true);
    await unmount(renderer);

    const retry = await renderWithState(node, 'complete', enabledCacheConfig);
    expect(engineState.renderCalls).toBe(2);
    await unmount(retry);
  });

  test('shows SVG parser errors instead of leaving the diagram blank', async () => {
    const renderer = await renderWithState(createDiagramNode(true, 'dot'), 'complete');
    await resolveEngine({ ...successfulResult(), payload: '__parse_error__' });

    expect(hasTestId(renderer, 'supramark-diagram-error')).toBe(true);
    expect(JSON.stringify(renderer.toJSON())).toContain('SVG parsing failed: bad xml');
    await unmount(renderer);
  });

  test.each(['__parse_error__', '<html/>', '<path d="M0 0"/>'])(
    'rejects %s, retries on remount and caches only the valid SVG',
    async payload => {
      const node = createDiagramNode(true, 'dot');
      const mount = () => renderWithState(node, 'complete', enabledCacheConfig);
      const first = await mount();
      await resolveEngine({ ...successfulResult(), payload });
      expect(hasTestId(first, 'supramark-diagram-error')).toBe(true);
      expect(JSON.stringify(first.toJSON())).toContain('SVG parsing failed:');
      await unmount(first);

      const retry = await mount();
      expect(engineState.renderCalls).toBe(2);
      await resolveEngine(successfulResult());
      expect(retry.root.findAll(node => node.type === 'SvgAst')).toHaveLength(1);
      await unmount(retry);

      const restored = await mount();
      expect(engineState.renderCalls).toBe(2);
      expect(restored.root.findAll(node => node.type === 'SvgAst')).toHaveLength(1);
      await unmount(restored);
    }
  );

  test('reports a missing SVG root when the XML parser returns null', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete');
    await resolveEngine({ ...successfulResult(), payload: '__no_root__' });
    expect(hasTestId(renderer, 'supramark-diagram-error')).toBe(true);
    await unmount(renderer);
  });

  test('keeps normalization failures distinguishable from engine render failures', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete');
    await resolveEngine(normalizationFailureResult());

    expect(hasTestId(renderer, 'supramark-diagram-error')).toBe(true);
    expect(JSON.stringify(renderer.toJSON())).toContain('SVG normalization failed:');
    await unmount(renderer);
  });

  test('deduplicates an in-flight render shared by equivalent diagram nodes', async () => {
    const node = createDiagramNode(true);
    const firstRenderer = await renderWithState(node, 'complete', enabledCacheConfig);
    const secondRenderer = await renderWithState(node, 'complete', enabledCacheConfig);

    expect(engineState.renderCalls).toBe(1);
    await resolveEngine(successfulResult());
    expect(hasTestId(firstRenderer, 'supramark-diagram-svg')).toBe(true);
    expect(hasTestId(secondRenderer, 'supramark-diagram-svg')).toBe(true);

    await unmount(firstRenderer);
    await unmount(secondRenderer);
  });

  test('does not let one engine policy reconfigure and evict another engine cache', async () => {
    const config = {
      engines: {
        mermaid: { cache: { enabled: true, maxSize: 5 } },
        dot: { cache: { enabled: true, maxSize: 1 } },
      },
    };
    const mermaid = createDiagramNode(true, 'mermaid', 'graph TD; A-->B;');
    const dot = createDiagramNode(true, 'dot', 'digraph { a -> b }');

    const mermaidRenderer = await renderWithState(mermaid, 'complete', config);
    await resolveEngine(successfulResult());
    await unmount(mermaidRenderer);

    const dotRenderer = await renderWithState(dot, 'complete', config);
    await resolveEngine({ ...successfulResult(), engine: 'dot' });
    await unmount(dotRenderer);
    expect(engineState.renderCalls).toBe(2);

    const restoredMermaid = await renderWithState(mermaid, 'complete', config);
    expect(engineState.renderCalls).toBe(2);
    expect(hasTestId(restoredMermaid, 'supramark-diagram-svg')).toBe(true);
    await unmount(restoredMermaid);
  });

  // --- #211/#217: lock the diagram width contract. The diagram declares the
  // SVG's intrinsic width so a shrink-wrapped parent (a bubble with only a max
  // width) still expands, and the container caps it through maxWidth:'100%';
  // the window/screen size takes no part. Dimensions is mocked at 375 wide —
  // none of the expectations below may depend on it. ---
  function diagramBoxNode(renderer: ReactTestRenderer, state = 'svg') {
    return renderer.root.findByProps({ testID: `supramark-diagram-${state}` });
  }

  function diagramBoxStyle(renderer: ReactTestRenderer, state = 'svg'): Record<string, unknown> {
    const style = diagramBoxNode(renderer, state).props.style as
      | Record<string, unknown>
      | Record<string, unknown>[];
    // StyleSheet.create is an identity mock, so the style array holds plain objects.
    return Object.assign({}, ...(Array.isArray(style) ? style : [style]));
  }

  /** Simulates the native layout reporting the width the container granted. */
  async function grantWidth(
    renderer: ReactTestRenderer,
    width: number
  ): Promise<void> {
    const box = diagramBoxNode(renderer);
    await act(async () => {
      box.props.onLayout({
        nativeEvent: { layout: { x: 0, y: 0, width, height: 0 } },
      });
      await Promise.resolve();
    });
  }

  test('declares the intrinsic width and leaves the final width to the container', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete');
    await resolveEngine(wideResult());

    const style = diagramBoxStyle(renderer);
    expect(style.width).toBe(1000);
    // 1000 / 2 — the height follows the width so the box matches the drawing.
    expect(style.height).toBe(500);
    expect(style.maxWidth).toBe('100%');
    await unmount(renderer);
  });

  test.each([...BUILT_IN_DIAGRAM_ENGINES, 'vegalite', 'custom'])(
    'reserves the same height for %s while receiving, rendering and displaying the SVG',
    async engine => {
      const node = createDiagramNode(false, engine);
      const config = { height: 240, maxWidth: 360, align: 'center' } as const;
      const renderer = await renderWithState(node, 'streaming', config);
      expect(diagramBoxStyle(renderer, 'receiving').height).toBe(240);
      expect(engineState.renderCalls).toBe(0);

      await updateState(renderer, node, 'complete', config);
      expect(diagramBoxStyle(renderer, 'rendering').height).toBe(240);
      await resolveEngine({ ...wideResult(), engine });

      expect(diagramBoxStyle(renderer)).toMatchObject({
        width: 360,
        maxWidth: '100%',
        height: 240,
        alignSelf: 'center',
      });
      expect(renderer.root.findByType('SvgAst').props.override).toMatchObject({
        width: '100%',
        height: '100%',
        preserveAspectRatio: 'xMidYMid meet',
      });
      expect(engineState.renderCalls).toBe(1);
      await unmount(renderer);
    }
  );

  test('aligns the box and the contained drawing without regenerating the SVG', async () => {
    const node = createDiagramNode(true, 'd2');
    const renderer = await renderWithState(node, 'complete', { height: 180 });
    await resolveEngine(tallResult());
    for (const [align, alignSelf, preserveAspectRatio] of [
      ['left', 'flex-start', 'xMinYMid meet'],
      ['center', 'center', 'xMidYMid meet'],
      ['right', 'flex-end', 'xMaxYMid meet'],
      [undefined, undefined, 'xMidYMid meet'],
    ] as const) {
      await updateState(renderer, node, 'complete', { height: 180, align });
      expect(diagramBoxStyle(renderer).alignSelf).toBe(alignSelf);
      expect(renderer.root.findByType('SvgAst').props.override.preserveAspectRatio).toBe(
        preserveAspectRatio
      );
    }
    expect(engineState.renderCalls).toBe(1);
    await unmount(renderer);
  });

  test('allows alignment with automatic height and falls back for unknown alignment', async () => {
    const node = createDiagramNode(true);
    const renderer = await renderWithState(node, 'complete', { align: 'right', maxWidth: 350 });
    expect(diagramBoxStyle(renderer, 'rendering')).toMatchObject({
      alignSelf: 'flex-end',
      maxWidth: 350,
    });
    await resolveEngine(wideResult());
    await grantWidth(renderer, 250);
    expect(diagramBoxStyle(renderer)).toMatchObject({ height: 125, alignSelf: 'flex-end' });
    await updateState(renderer, node, 'complete', { align: 'invalid' as 'right' });
    expect(diagramBoxStyle(renderer).alignSelf).toBeUndefined();
    const svg = renderer.root.findByType('SvgAst');
    expect(svg.props.override.preserveAspectRatio).toBe('xMidYMid meet');
    await unmount(renderer);
  });

  test('uses physical left and right even when Yoga lays out in RTL', async () => {
    const node = createDiagramNode(true);
    const renderer = await renderWithState(node, 'complete');
    const previous = mockI18nManager.isRTL;
    try {
      mockI18nManager.isRTL = true;
      await resolveEngine(tallResult());
      await updateState(renderer, node, 'complete', { height: 100, align: 'right' });
      expect(diagramBoxStyle(renderer).alignSelf).toBe('flex-start');
      const svg = renderer.root.findByType('SvgAst');
      expect(svg.props.override.preserveAspectRatio).toBe('xMaxYMid meet');
      await updateState(renderer, node, 'complete', { height: 100, align: 'left' });
      expect(diagramBoxStyle(renderer).alignSelf).toBe('flex-end');
      expect(svg.props.override.preserveAspectRatio).toBe('xMinYMid meet');
    } finally {
      mockI18nManager.isRTL = previous;
      await unmount(renderer);
    }
  });

  test('keeps even a small reserved height when an engine fails', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete', { height: 8 });
    await resolveEngine(failedResult());
    // Yoga sizes a box to at least the sum of its vertical padding and borders.
    expect(diagramBoxStyle(renderer, 'error')).toMatchObject({
      height: 8,
      padding: 0,
      borderWidth: 0,
      overflow: 'hidden',
    });
    expect(JSON.stringify(renderer.toJSON())).toContain('Render failed');
    await unmount(renderer);
  });

  test('changes the box height without restarting an uncached render', async () => {
    const node = createDiagramNode(true, 'd2');
    const config = (height?: number) => ({ height, engines: { d2: { timeoutMs: 5000 } } });
    const renderer = await renderWithState(node, 'complete', config(220));
    await updateState(renderer, node, 'complete', config(300));
    expect(engineState.renderCalls).toBe(1);
    await resolveEngine(wideResult());
    expect(diagramBoxStyle(renderer).height).toBe(300);
    await updateState(renderer, node, 'complete', config(160));
    expect(diagramBoxStyle(renderer).height).toBe(160);
    await updateState(renderer, node, 'complete', config());
    await grantWidth(renderer, 250);
    expect(diagramBoxStyle(renderer).height).toBe(125);
    expect(engineState.renderCalls).toBe(1);
    await unmount(renderer);
  });

  test('keeps a finished SVG across equivalent options and rerenders for new engine inputs', async () => {
    const node = createDiagramNode(true, 'd2', 'A -> B');
    const config = (height: number, timeoutMs = 5000) => ({
      height,
      engines: { d2: { timeoutMs, cache: { enabled: false } } },
    });
    const renderer = await renderWithState(node, 'complete', config(200));
    await resolveEngine(wideResult());
    const svg = renderer.root.findByType('SvgAst');
    await updateState(renderer, node, 'complete', { ...config(300), align: 'right' });
    expect(hasTestId(renderer, 'supramark-diagram-rendering')).toBe(false);
    expect(renderer.root.findByType('SvgAst')).toBe(svg);
    expect(diagramBoxStyle(renderer)).toMatchObject({ height: 300, alignSelf: 'flex-end' });
    expect(engineState.renderCalls).toBe(1);

    await updateState(renderer, node, 'complete', config(300, 8000));
    expect(engineState.renderCalls).toBe(2);
    expect(engineState.lastRequest?.options?.timeout).toBe(8000);
    await resolveEngine(wideResult());
    await updateState(renderer, { ...node, code: 'B -> C' }, 'complete', config(300, 8000));
    expect(engineState.renderCalls).toBe(3);
    expect(engineState.lastRequest?.code).toBe('B -> C');
    await unmount(renderer);
  });

  test('shares the cached SVG across different box heights, including tall diagrams', async () => {
    const node = createDiagramNode(true);
    const first = await renderWithState(node, 'complete', enabledCacheConfig);
    await resolveEngine(tallResult());
    expect(diagramBoxStyle(first)).toMatchObject({ width: 5, height: 500 });
    await unmount(first);
    const next = await renderWithState(node, 'complete', { ...enabledCacheConfig, height: 650 });
    expect(diagramBoxStyle(next)).toMatchObject({ width: 100, height: 650 });
    expect(engineState.renderCalls).toBe(1);
    await unmount(next);
  });

  test('reserves height for SVGs without dimensions', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete', { height: 180 });
    await resolveEngine(sizelessResult());
    expect(diagramBoxStyle(renderer)).toMatchObject({ width: 300, height: 180 });
    await unmount(renderer);
  });

  test.each([0, -10, Number.NaN, Number.POSITIVE_INFINITY, '240' as unknown as number])(
    'uses automatic layout for an invalid height of %s',
    async height => {
      const renderer = await renderWithState(createDiagramNode(true), 'complete', { height });
      expect(diagramBoxStyle(renderer, 'rendering').height).toBeUndefined();
      await resolveEngine(wideResult());
      await grantWidth(renderer, 250);
      expect(diagramBoxStyle(renderer).height).toBe(125);
      await unmount(renderer);
    }
  );

  test('derives the box height from the width the container grants', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete');
    await resolveEngine(wideResult());
    // Yoga derives an `aspectRatio` height from the declared 1000 while the
    // container clamps the box to 250, which would leave the surplus as blank
    // space below the drawing; the granted width has to drive the height.
    await grantWidth(renderer, 250);

    expect(diagramBoxStyle(renderer).height).toBe(125);
    await unmount(renderer);
  });

  test('caps a wide diagram at the configured diagram.maxWidth', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete', {
      maxWidth: 200,
    });
    await resolveEngine(wideResult());

    const style = diagramBoxStyle(renderer);
    expect(style.width).toBe(200);
    expect(style.height).toBe(100);
    expect(style.maxWidth).toBe('100%');
    await unmount(renderer);
  });

  test('renders a small diagram at its intrinsic size instead of upscaling it', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete', {
      maxWidth: 200,
    });
    // Intrinsic 10 stays untouched: previous releases upscaled it to a 0.6×
    // floor of the display cap.
    await resolveEngine(successfulResult());

    const style = diagramBoxStyle(renderer);
    expect(style.width).toBe(10);
    expect(style.height).toBe(10);
    await unmount(renderer);
  });

  test('trims a tall diagram width so its aspect-derived height stays in budget', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete');
    await resolveEngine(tallResult());

    const style = diagramBoxStyle(renderer);
    // 500 × 100 / 10000 = 5 wide, and 5 / 0.01 = 500 tall.
    expect(style.width).toBe(5);
    expect(style.height).toBe(500);
    await unmount(renderer);
  });

  test('falls back to a fixed size for an SVG that exposes no intrinsic size', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete');
    await resolveEngine(sizelessResult());

    const style = diagramBoxStyle(renderer);
    // Never width:'100%': it resolves to 0 inside a shrink-wrapped bubble and
    // would collapse it (the host has a regression test for exactly that).
    expect(style.width).toBe(300);
    expect(style.height).toBe(300);
    await unmount(renderer);
  });

  test('preserves a self-closing SVG root when deriving the viewBox', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete');
    await resolveEngine({ ...successfulResult(), payload: '<svg width="10" height="20"/>' });
    const svg = renderer.root.findAll(node => node.type === 'SvgAst')[0];
    const xml = svg.props.ast.children[0].children[0].children[0];
    expect(xml).toBe('<svg viewBox="0 0 10 20"/>');
    await unmount(renderer);
  });

  test('scales the svg to the box instead of to a fixed pixel size', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete');
    await resolveEngine(wideResult());

    // The root <svg> scales to the measured diagram box.
    const svg = renderer.root.findAll(node => node.type === 'SvgAst')[0];
    expect(svg?.props.override).toMatchObject({ width: '100%', height: '100%' });
    await unmount(renderer);
  });

  test('does not clip the diagram box', async () => {
    const renderer = await renderWithState(createDiagramNode(true), 'complete');
    await resolveEngine(wideResult());

    // Engines emit viewBoxes that do not cover their own drawing (upstream
    // Mermaid does this for clustered flowcharts), so clipping to the viewport
    // would truncate the diagram. Browsers clip; RN hosts show it whole.
    expect(diagramBoxStyle(renderer).overflow).toBeUndefined();
    await unmount(renderer);
  });
});
