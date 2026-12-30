import React, { useEffect, useState } from 'react';
import { Platform, Text, View, type TextStyle } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { getSvgViewBoxSize } from '@supramark/engines';
import { createReactNativeDiagramEngine } from '@supramark/engines/rn';
import { MathLine, macMathLayout } from './inlineMathLayout';
import { normalizeSvgLight } from './svgUtils';

function buildMathRenderOptions(displayMode: boolean, timeoutMs?: number): Record<string, unknown> {
  const options: Record<string, unknown> = { displayMode };
  if (typeof timeoutMs === 'number' && timeoutMs > 0 && Number.isFinite(timeoutMs)) {
    options.timeout = timeoutMs;
  }
  return options;
}

interface MathInlineProps {
  value: string;
  textStyle?: TextStyle;
  inlineFontSize?: number;
  inlineColor?: TextStyle['color'];
  timeoutMs?: number;
}

interface InlineImage {
  svg: string;
  width: number;
  height: number;
  ascent?: number;
  below?: number;
  lineHeight?: number;
}

const defaultDiagramEngine = createReactNativeDiagramEngine();

export const MathInline: React.FC<MathInlineProps> = ({
  value,
  textStyle,
  inlineFontSize,
  inlineColor,
  timeoutMs,
}) => {
  const line = React.useContext(MathLine);
  const useBaseline = Platform.OS === 'macos' && line !== null;
  const color = inlineColor ?? line?.color ?? textStyle?.color ?? '#000000';
  const fontSize = inlineFontSize ?? line?.fontSize ?? textStyle?.fontSize ?? 14;
  const [image, setImage] = useState<InlineImage | null>(null);

  useEffect(() => {
    let cancelled = false;
    setImage(null);

    defaultDiagramEngine
      .render({
        engine: 'math',
        code: value,
        options: buildMathRenderOptions(false, timeoutMs),
      })
      .then(result => {
        if (cancelled) return;
        if (!result.success || result.format !== 'svg') {
          throw new Error(result.error?.details || result.payload);
        }

        const normalized = normalizeSvgLight(result.payload);
        const size = getSvgViewBoxSize(normalized);
        if (!size) {
          throw new Error('Math SVG viewBox is missing');
        }

        const dimensions = useBaseline ? macMathLayout(normalized, size, fontSize) : size;
        setImage({ svg: normalized, ...dimensions });
      })
      .catch(() => {
        // Keep the TeX fallback visible on engine or SVG errors.
        if (!cancelled) setImage(null);
      });

    return () => {
      cancelled = true;
    };
  }, [value, fontSize, timeoutMs, useBaseline]);

  React.useLayoutEffect(() => {
    if (image?.lineHeight && line) return line.measure(image.lineHeight);
  }, [line, image]);

  return <InlineContent image={image} fontSize={fontSize} value={value} color={color} />;
};

function InlineContent({
  image,
  color,
  fontSize,
  value,
}: {
  image: InlineImage | null;
  color: TextStyle['color'];
  fontSize: number;
  value: string;
}) {
  const line = React.useContext(MathLine);
  if (!image) {
    return (
      <Text
        style={{
          fontFamily: 'Menlo',
          fontSize: fontSize * 0.8,
          backgroundColor: '#f0eaff',
          color: '#6b21a8',
          paddingHorizontal: 3,
          borderRadius: 2,
        }}
      >
        {value}
      </Text>
    );
  }

  // Fabric anchors the bottom of the attachment at the baseline. Only
  // the ascent belongs above it. Without text, Fabric has no font metrics
  // for the baseline offset, so the attachment must contain its full depth.
  if (image.ascent !== undefined) {
    // A formula-only cell has no native glyphs to establish its baseline.
    // Reserve the system font ascent so the glyph aligns with adjacent cells.
    const paddingTop = line?.hasText ? 0 : Math.max(0, fontSize - image.ascent);
    const height = line?.hasText
      ? image.ascent
      : Math.max(
          Math.ceil(1.2 * fontSize),
          paddingTop + image.height + Math.ceil(image.below ?? 0)
        );
    return (
      <View
        collapsable={false}
        style={{
          width: image.width,
          height,
          paddingTop,
          overflow: 'visible',
        }}
      >
        <SvgXml
          xml={image.svg}
          color={color}
          width={image.width}
          height={image.height}
          style={image.below ? { top: image.below } : undefined}
        />
      </View>
    );
  }

  // MathJax uses 1000 units per em. Ink height varies by expression. Keep
  // one atomic attachment (and one selection offset) and scale it down only
  // when it cannot fit even on its own line. A resize never re-runs MathJax.
  const scale = Math.min(fontSize / 1000, (line?.maxWidth ?? Infinity) / image.width);
  const width = Math.min(line?.maxWidth ?? Infinity, Math.max(1, Math.ceil(image.width * scale)));
  const height = Math.max(1, Math.ceil(image.height * scale));
  return <SvgXml xml={image.svg} color={color} width={width} height={height} />;
}
