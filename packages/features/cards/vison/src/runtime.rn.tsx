/**
 * Vison React Native container renderer.
 *
 * Designed to be passed to `<Supramark containerRenderers={{ vison }} />`
 * on the RN side. Lazy-imports `@actrium/vison-rn` so consumers who
 * never include a `:::vison` block don't pay for the renderer bundle.
 */

import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import type { SupramarkContainerNode } from '@supramark/core';
import type { VisonSpec } from './feature.js';

// Loose typing for the RN renderer args — the core ContainerRendererRN
// signature lives in @supramark/rn but we don't want a hard dep here.
interface RNContainerArgs {
  node: SupramarkContainerNode;
  key: string | number;
}

type VisonRNRendererComponent = React.ComponentType<{ data: VisonSpec }>;

interface VisonRNModule {
  VisonRNRenderer?: VisonRNRendererComponent;
  default?: VisonRNRendererComponent;
}

let cachedRenderer: VisonRNRendererComponent | null = null;
let rendererPromise: Promise<VisonRNRendererComponent> | null = null;

async function loadRenderer(): Promise<VisonRNRendererComponent> {
  if (cachedRenderer) return cachedRenderer;
  if (!rendererPromise) {
    rendererPromise = import('@actrium/vison-rn' as string).then((mod: VisonRNModule) => {
      const Component = mod.VisonRNRenderer ?? mod.default;
      if (!Component) {
        throw new Error('@actrium/vison-rn did not export VisonRNRenderer');
      }
      cachedRenderer = Component;
      return cachedRenderer;
    });
  }
  return rendererPromise;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// The parser guarantees a JSON object, but nested nodes and props are unchecked.
function isRenderableSpec(value: unknown): value is VisonSpec {
  if (!isRecord(value)) return false;
  const { type, props, style, children } = value;
  if (props !== undefined && !isRecord(props)) return false;
  if (style !== undefined && !isRecord(style)) return false;
  if (children !== undefined && (!Array.isArray(children) || !children.every(isRenderableSpec))) {
    return false;
  }
  switch (type) {
    case 'container':
    case 'divider':
      return true;
    case 'text':
      return typeof props?.text === 'string' || typeof props?.text === 'number';
    case 'image':
      return typeof props?.src === 'string';
    case 'markdown':
      return typeof props?.content === 'string';
    default:
      return false;
  }
}

export function renderVisonContainerRN({ node, key }: RNContainerArgs) {
  const { spec, parseError, source } = node.data ?? {};
  if (parseError || !isRenderableSpec(spec)) {
    return (
      <View key={key} style={styles.errorBox}>
        <Text style={styles.errorTitle}>
          Vison parse error: {typeof parseError === 'string' ? parseError : 'invalid spec'}
        </Text>
        {typeof source === 'string' && <Text style={styles.errorBody}>{source}</Text>}
      </View>
    );
  }

  return <VisonAsync key={key} spec={spec} />;
}

const VisonAsync: React.FC<{ spec: VisonSpec }> = ({ spec }) => {
  const [Renderer, setRenderer] = useState<VisonRNRendererComponent | null>(cachedRenderer);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (Renderer) return;
    let cancelled = false;
    loadRenderer().then(
      r => {
        if (!cancelled) setRenderer(() => r);
      },
      e => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [Renderer]);

  if (error) {
    return (
      <View style={styles.loadingBox}>
        <Text style={styles.errorTitle}>Failed to load Vison renderer: {error}</Text>
      </View>
    );
  }

  if (!Renderer) {
    return (
      <View style={styles.loadingBox}>
        <ActivityIndicator size="small" />
        <Text style={styles.loadingText}>Loading Vison card…</Text>
      </View>
    );
  }

  return <Renderer data={spec} />;
};

const styles = StyleSheet.create({
  errorBox: {
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#f0a39c',
    backgroundColor: '#fff5f4',
    marginBottom: 8,
  },
  errorTitle: {
    color: '#a8071a',
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 4,
  },
  errorBody: {
    color: '#a8071a',
    fontSize: 11,
    fontFamily: 'monospace',
  },
  loadingBox: {
    padding: 8,
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8,
  },
  loadingText: {
    fontSize: 12,
    color: '#888',
    marginLeft: 6,
  },
});
