import React, { createContext, useCallback, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, type StyleProp, type TextStyle, type Text } from 'react-native';
import type { SupramarkNode } from '@supramark/core';

type Measure = (height: number) => () => void;
export const MathLine = createContext<{
  fontSize: number;
  measure: Measure;
  hasText: boolean;
} | null>(null);

function contains(node: SupramarkNode, type: SupramarkNode['type']): boolean {
  return (
    node.type === type ||
    ('children' in node && Boolean(node.children?.some(child => contains(child, type))))
  );
}

interface InlineLine {
  style: StyleProp<TextStyle>;
  children: React.ComponentProps<typeof Text>['children'];
  lineHeight?: number;
}

export function useInlineMathLine(
  node: SupramarkNode,
  style: StyleProp<TextStyle>,
  children: InlineLine['children'],
  inlineMarker = ''
): InlineLine {
  const enabled = Platform.OS === 'macos' && contains(node, 'math_inline');
  const hasText =
    enabled && (inlineMarker.length > 0 || contains(node, 'text') || contains(node, 'inline_code'));
  const text = enabled ? StyleSheet.flatten(style) : undefined;
  const fontSize = text?.fontSize ?? 14;
  const heights = useRef<Map<symbol, number> | null>(null);
  const [required, setRequired] = useState(0);
  const measure = useCallback((height: number) => {
    const entries = (heights.current ??= new Map<symbol, number>());
    const key = Symbol();
    entries.set(key, height);
    setRequired(Math.max(...entries.values()));
    return () => {
      entries.delete(key);
      setRequired(Math.max(0, ...entries.values()));
    };
  }, []);
  const value = useMemo(() => ({ fontSize, measure, hasText }), [fontSize, measure, hasText]);
  if (!enabled) return { style, children, lineHeight: undefined };

  const lineHeight = required > (text?.lineHeight ?? 0) ? required : undefined;
  return {
    style: lineHeight ? [style, { lineHeight }] : style,
    lineHeight,
    children: <MathLine.Provider value={value}>{children}</MathLine.Provider>,
  };
}

// MathJax SVG coordinates use 1000 units per em and y=0 at the text baseline.
export function macMathLayout(svg: string, size: { width: number; height: number }, em: number) {
  const top = Number(
    svg
      .match(/viewBox="([^"]+)"/)?.[1]
      .trim()
      .split(/[\s,]+/)[1]
  );
  if (!Number.isFinite(top)) throw new Error('Invalid math SVG baseline');
  const width = Math.max(1, Math.ceil((size.width * em) / 1000));
  const height = Math.max(1, Math.ceil((size.height * em) / 1000));
  const ascent = Math.max(1, Math.ceil((-top * em) / 1000));
  const depth = height - ascent;
  // On a wrapped attachment-only line, TextKit has no glyph descender.
  // Fabric leaves half the excess over the system font height below the
  // baseline. On mixed lines the baseline is at least 0.3 em below center.
  const fontHeight = Math.ceil(em * 1.2);
  const lineHeight = Math.max(fontHeight + 2 * depth, Math.ceil(2 * (ascent - 0.3 * em)));
  return { width, height, ascent, lineHeight };
}
