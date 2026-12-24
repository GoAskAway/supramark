import React, { useEffect, useState } from 'react';
import { Text, View, type TextStyle } from 'react-native';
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
  timeoutMs?: number;
}

interface InlineImage {
  svg: string;
  width: number;
  height: number;
  ascent?: number;
  lineHeight?: number;
}

function fitToHeight(size: { width: number; height: number }, targetHeight: number) {
  const scale = targetHeight / size.height;
  return {
    width: Math.max(1, Math.ceil(size.width * scale)),
    height: Math.max(1, Math.ceil(targetHeight)),
  };
}

const defaultDiagramEngine = createReactNativeDiagramEngine();

export const MathInline: React.FC<MathInlineProps> = ({ value, textStyle, timeoutMs }) => {
  const line = React.useContext(MathLine);
  const useBaseline = line !== null;
  const fontSize = line?.fontSize ?? textStyle?.fontSize ?? 16;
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

        const dimensions = useBaseline
          ? macMathLayout(normalized, size, fontSize)
          : fitToHeight(size, fontSize * 1.2);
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

  return <InlineContent image={image} fontSize={fontSize} value={value} />;
};

function InlineContent({
  image,
  fontSize,
  value,
}: {
  image: InlineImage | null;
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
  if (image.ascent) {
    return (
      <View
        collapsable={false}
        style={{
          width: image.width,
          height: line?.hasText ? image.ascent : image.height,
          overflow: 'visible',
        }}
      >
        <SvgXml xml={image.svg} width={image.width} height={image.height} />
      </View>
    );
  }

  return <SvgXml xml={image.svg} width={image.width} height={image.height} />;
}
