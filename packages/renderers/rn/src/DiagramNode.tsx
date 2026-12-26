import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  I18nManager,
  type LayoutChangeEvent,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SvgAst } from 'react-native-svg';
import { parseDecodedSvg } from './svgAst';
import type {
  SupramarkDiagramNode,
  SupramarkDiagramConfig,
  SupramarkDiagramEngineConfig,
} from '@supramark/core';
import { shouldDeferDiagramRender } from '@supramark/core';
import type { DiagramErrorInfo, DiagramRenderResult, DiagramRenderService } from '@supramark/engines';
import { createReactNativeDiagramEngine } from '@supramark/engines/rn';
import { normalizeSvg, normalizeSvgLight, stripRootSvgSize } from './svgUtils';
import { DiagramErrorContext } from './diagramErrorContext';
import { useDiagramVisibility } from './viewport';
import { SourceStateContext } from './SourceStateContext';
import { getRendererCache, resolveDiagramCachePolicy, stableSerialize } from './renderCache';

export interface DiagramNodeProps {
  node: SupramarkDiagramNode;
  /** Optional engine override for renderer composition and deterministic tests. */
  diagramEngine?: DiagramRenderService;
  /**
   * Diagram subsystem config.
   *
   * - Passed in via SupramarkConfig.diagram from the host;
   * - Used to inject per-engine defaults (server / timeout / etc.);
   * - Per-node `node.meta` still overrides these defaults.
   */
  diagramConfig?: SupramarkDiagramConfig;
  /** Global cache option used only when diagram-specific policies do not override it. */
  globalCache?: boolean;
}

const defaultDiagramEngine = createReactNativeDiagramEngine();

// Keep the original diagnostic for the default UI without flattening the host error.
class DiagramRenderError extends Error {
  constructor(
    readonly info: DiagramErrorInfo,
    payload: string
  ) {
    super(`${info.message}: ${info.details || payload}`);
  }
}

interface CachedDiagramResult {
  key: string;
  ast: ReturnType<typeof parseDecodedSvg>;
  svgWidth: number;
  svgHeight: number;
  sourceLength: number;
}

function prepareDiagram(svg: string, key: string): CachedDiagramResult {
  const viewBoxMatch = svg.match(/viewBox="([^"]+)"/);
  const widthAttrMatch = svg.match(/<svg[^>]*\bwidth="([^"]+)"/);
  const heightAttrMatch = svg.match(/<svg[^>]*\bheight="([^"]+)"/);

  let svgWidth = 0;
  let svgHeight = 0;

  if (viewBoxMatch) {
    const parts = viewBoxMatch[1].split(/[\s,]+/);
    if (parts.length === 4) {
      svgWidth = parseFloat(parts[2]);
      svgHeight = parseFloat(parts[3]);
    }
  }

  if (svgWidth <= 0 && widthAttrMatch) svgWidth = parseFloat(widthAttrMatch[1]);
  if (svgHeight <= 0 && heightAttrMatch) svgHeight = parseFloat(heightAttrMatch[1]);

  let scalableSvg = svg;
  if (!viewBoxMatch && svgWidth > 0 && svgHeight > 0) {
    scalableSvg = scalableSvg.replace(
      /<svg\b/,
      `<svg viewBox="0 0 ${svgWidth} ${svgHeight}"`
    );
  }

  scalableSvg = stripRootSvgSize(scalableSvg);

  try {
    return { key, ast: parseDecodedSvg(scalableSvg), svgWidth, svgHeight, sourceLength: svg.length };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`SVG parsing failed: ${message}`);
  }
}

// Engine identities prevent an injected renderer from reading another engine's result.
const diagramEngineIds = new WeakMap<DiagramRenderService, number>();
let nextDiagramEngineId = 1;

/** Returns a stable process-local identity for a diagram engine instance. */
function getDiagramEngineId(engine: DiagramRenderService): number {
  const existing = diagramEngineIds.get(engine);
  if (existing !== undefined) {
    return existing;
  }

  const next = nextDiagramEngineId++;
  diagramEngineIds.set(engine, next);
  return next;
}

export const DiagramNode: React.FC<DiagramNodeProps> = ({
  node,
  diagramConfig,
  globalCache,
  diagramEngine = defaultDiagramEngine,
}) => {
  const diagramErrorFallback = useContext(DiagramErrorContext);
  const sourceState = useContext(SourceStateContext);
  // Open fences remain in a receiving state while their source can still grow.
  const deferRender = shouldDeferDiagramRender(node, sourceState);
  const normalizedEngine = String(node.engine || '').toLowerCase();
  const engineConfig = diagramConfig?.engines?.[node.engine];
  const defaultTimeoutMs = diagramConfig?.defaultTimeoutMs;
  const options = useMemo(
    () => buildRenderOptions(node.meta, engineConfig, defaultTimeoutMs),
    [node.meta, engineConfig, defaultTimeoutMs]
  );
  const cachePolicy = useMemo(
    () => resolveDiagramCachePolicy(engineConfig?.cache, diagramConfig?.defaultCache, globalCache),
    [engineConfig?.cache, diagramConfig?.defaultCache, globalCache]
  );
  const diagramCache = getRendererCache<CachedDiagramResult>(
    `diagram:${normalizedEngine}`,
    cachePolicy,
    value => value.sourceLength
  );
  // Include every render-affecting input so cached SVG cannot cross option variants.
  const diagramCacheKey = useMemo(
    () =>
      `${getDiagramEngineId(diagramEngine)}\u0000${normalizedEngine}\u0000${node.code}\u0000${stableSerialize(options)}`,
    [diagramEngine, node.code, normalizedEngine, options]
  );
  // Inline host configs can recreate equivalent options on every render.
  // Use the key above to restart work and pass the original values to the engine.
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const [prepared, setPrepared] = useState<CachedDiagramResult | null>(() =>
    deferRender ? null : (diagramCache?.get(diagramCacheKey) ?? null)
  );
  // The effect still holds the previous result on the first render after a key change.
  // Use the new graph's cached size immediately, or wait for its own result.
  const diagram =
    prepared && prepared.key !== diagramCacheKey ? diagramCache?.get(diagramCacheKey) : prepared;
  const [failure, setFailure] = useState<{
    key: string;
    message: string;
    info: DiagramErrorInfo;
  } | null>(null);
  // A changed source can render before the effect clears the previous failure.
  const error = failure?.key === diagramCacheKey ? failure : null;
  // Width granted by the container, reported by the diagram box's own onLayout.
  // Placeholder states deliberately do not report: they shrink-wrap their own
  // spinner/text, so their width is not the container's and would poison the
  // first frame's box height.
  const [measuredWidth, setMeasuredWidth] = useState<number>(0);

  const visibility = useDiagramVisibility(
    diagram && !error && !deferRender ? diagram.key : null
  );
  const handleLayout = (event: LayoutChangeEvent) => {
    visibility.onLayout?.();
    const next = Math.max(0, Math.floor(event.nativeEvent.layout.width));
    setMeasuredWidth((prev) => (prev === next ? prev : next));
  };

  useEffect(() => {
    if (deferRender) {
      setFailure(null);
      setPrepared(null);
      return;
    }

    let cancelled = false;
    setFailure(null);
    const cached = diagramCache?.get(diagramCacheKey);
    if (cached) {
      setPrepared(cached);
      return;
    }

    setPrepared(null);

    const renderOptions = optionsRef.current;
    // Reject invalid XML inside the shared promise so no mount can restore a failed diagram.
    const renderDiagram = async (): Promise<CachedDiagramResult> => {
      const result: DiagramRenderResult = await diagramEngine.render({
        engine: normalizedEngine,
        code: node.code,
        options: renderOptions,
      });

      if (!result.success) {
        if (result.error) throw new DiagramRenderError(result.error, result.payload);
        throw new Error(result.payload || 'Unknown error');
      }

      let normalized: string;
      try {
        normalized = result.payload.includes('<style')
          ? normalizeSvg(result.payload)
          : normalizeSvgLight(result.payload);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`SVG normalization failed: ${message}`);
      }
      if (!normalized.trim()) {
        throw new Error(`Empty SVG from ${normalizedEngine}`);
      }
      return prepareDiagram(normalized, diagramCacheKey);
    };

    const renderPromise = diagramCache
      ? diagramCache.getOrCreate(diagramCacheKey, renderDiagram)
      : renderDiagram();

    renderPromise
      .then(result => {
        if (cancelled) return;
        setPrepared(result);
      })
      .catch(err => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : String(err);
        const info: DiagramErrorInfo =
          err instanceof DiagramRenderError ? err.info : { code: 'render_error', message };
        setFailure({ key: diagramCacheKey, message, info });
      });

    return () => {
      cancelled = true;
    };
  }, [deferRender, node.code, normalizedEngine, diagramCache, diagramCacheKey, diagramEngine]);

  const height = isPositiveFinite(diagramConfig?.height) ? diagramConfig.height : undefined;
  const maxWidth = isPositiveFinite(diagramConfig?.maxWidth) ? diagramConfig.maxWidth : undefined;
  const { alignSelf, preserveAspectRatio } = diagramAlignment(diagramConfig?.align);
  const placeholderStyle =
    height === undefined && !alignSelf
      ? styles.placeholder
      : [
          styles.placeholder,
          height !== undefined && styles.fixedPlaceholder,
          { height, maxWidth, alignSelf },
        ];

  if (deferRender) {
    return (
      <View style={placeholderStyle} testID="supramark-diagram-receiving">
        <ActivityIndicator size="small" />
        <Text style={styles.placeholderText}>Receiving diagram ({node.engine})…</Text>
      </View>
    );
  }

  if (!diagram && !error) {
    return (
      <View style={placeholderStyle} testID="supramark-diagram-rendering">
        <ActivityIndicator size="small" />
        <Text style={styles.placeholderText}>Rendering diagram ({node.engine})…</Text>
      </View>
    );
  }

  if (error) {
    if (diagramErrorFallback) {
      const content = diagramErrorFallback({
        engine: node.engine,
        source: node.code,
        error: error.info,
      });
      return <>{content}</>;
    }
    return (
      <View style={placeholderStyle} testID="supramark-diagram-error">
        <Text style={styles.errorText}>Diagram render error: {error.message}</Text>
      </View>
    );
  }

  if (diagram) {
    const size = diagramBoxSize(diagram, measuredWidth, maxWidth, height);
    return (
      <View
        ref={visibility.ref}
        style={[styles.diagram, size, { alignSelf }]}
        onLayout={height === undefined ? handleLayout : visibility.onLayout}
        testID="supramark-diagram-svg"
      >
        {visibility.visible && (
          <SvgAst
            ast={diagram.ast}
            override={{ width: '100%', height: '100%', preserveAspectRatio }}
          />
        )}
      </View>
    );
  }
};

function diagramBoxSize(
  { svgWidth, svgHeight }: CachedDiagramResult,
  measuredWidth: number,
  maxWidth = Number.POSITIVE_INFINITY,
  height?: number
) {
  // Give shrink-wrapped chat bubbles a numeric width. The parent can still
  // narrow it through maxWidth: '100%' on the diagram view.
  const intrinsicWidth = isPositiveFinite(svgWidth)
    ? svgWidth
    : measuredWidth || FALLBACK_DIAGRAM_WIDTH;
  const width = Math.min(intrinsicWidth, maxWidth);
  if (height !== undefined) return { width, height };
  if (!isPositiveFinite(svgWidth) || !isPositiveFinite(svgHeight)) {
    return { width, height: FALLBACK_DIAGRAM_HEIGHT };
  }

  // In automatic layout, trim the width to stay within the height budget.
  // Yoga can grant less width than declared, so derive height from onLayout.
  const declaredWidth = Math.min(width, (MAX_DIAGRAM_HEIGHT * svgWidth) / svgHeight);
  const grantedWidth = measuredWidth > 0 ? Math.min(measuredWidth, declaredWidth) : declaredWidth;
  return { width: declaredWidth, height: grantedWidth / (svgWidth / svgHeight) };
}

// Yoga aligns the box relative to its parent. SVG independently aligns the
// drawing inside the box when fitting its height leaves horizontal space.
function diagramAlignment(align: SupramarkDiagramConfig['align']) {
  if (align === 'left' || align === 'right') {
    const left = align === 'left';
    return {
      alignSelf: left !== I18nManager.isRTL ? 'flex-start' : 'flex-end',
      preserveAspectRatio: left ? 'xMinYMid meet' : 'xMaxYMid meet',
    } as const;
  }
  return {
    alignSelf: align === 'center' ? 'center' : undefined,
    preserveAspectRatio: 'xMidYMid meet',
  } as const;
}

/**
 * Compose render options from per-engine global defaults +
 * node-specific meta overrides.
 *
 * Resolution order:
 * - diagramConfig.engines[engine] supplies engine-level defaults
 *   (server / timeout / etc.);
 * - fields on `node.meta` override those defaults;
 * - returns `undefined` when neither carries any options.
 */
function buildRenderOptions(
  meta: SupramarkDiagramNode['meta'],
  engineConfig?: SupramarkDiagramEngineConfig,
  defaultTimeoutMs?: number
): Record<string, unknown> | undefined {
  const base: Record<string, unknown> = {};

  if (engineConfig) {
    if (typeof engineConfig.server === 'string') {
      base.server = engineConfig.server;
      base.plantumlServer = engineConfig.server;
    }
    if (typeof engineConfig.timeoutMs === 'number') {
      base.timeout = engineConfig.timeoutMs;
    }
    if (engineConfig.cache) {
      base.cache = engineConfig.cache;
    }

    for (const [key, value] of Object.entries(engineConfig as Record<string, unknown>)) {
      if (value === undefined) continue;
      if (key === 'enabled' || key === 'timeoutMs' || key === 'server' || key === 'cache') continue;
      base[key] = value;
    }
  }

  if (base.timeout === undefined && isPositiveFinite(defaultTimeoutMs)) {
    base.timeout = defaultTimeoutMs;
  }

  if (!meta) {
    return Object.keys(base).length > 0 ? base : undefined;
  }

  return { ...base, ...meta };
}

// Engines lay tall diagrams out at their intrinsic width; without a budget a
// vertical flowchart would occupy an unbounded amount of the host's scroll
// view. The width is trimmed to honour this, so the aspect ratio stays exact.
const MAX_DIAGRAM_HEIGHT = 500;

// Size used when the SVG exposes no usable intrinsic width/height.
const FALLBACK_DIAGRAM_WIDTH = 300;
const FALLBACK_DIAGRAM_HEIGHT = 300;

/** True for a finite, positive number — the only values usable as a size. */
function isPositiveFinite(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

const styles = StyleSheet.create({
  diagram: {
    // The container owns the final width: a diagram narrower than the host
    // window (a chat bubble, a card, a side panel) must never paint outside it.
    maxWidth: '100%',
    // Deliberately not clipped. A viewport clip only matches a browser when the
    // engine's viewBox actually covers the drawing; where it does not (engines
    // have gaps here — see the flowchart cluster bounds fix in
    // crates/mermaid-little), clipping would silently truncate the diagram
    // instead of showing it whole. Hosts render the full drawing.
    // The engine's own bounds are covered by regression tests there
    // (flowchart_*_stay_inside_the_viewbox).
  },
  placeholder: {
    width: '100%',
    padding: 8,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#ccc',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Padding and borders would impose a minimum height on a small reserved box.
  fixedPlaceholder: {
    padding: 0,
    borderWidth: 0,
    overflow: 'hidden',
  },
  placeholderText: {
    fontSize: 12,
    color: '#666',
    marginLeft: 6,
  },
  errorText: {
    fontSize: 12,
    color: '#d4380d',
  },
});
