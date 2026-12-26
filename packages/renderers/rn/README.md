# @goaskaway/supramark-rn

## Install a release candidate

Check the published tags first. During staging, an unqualified install can
resolve to the empty `0.0.0-stage` placeholder. Use a matching set of `@rc`
packages and commit the application's lockfile. The card packages described
below require a release containing them. They are absent from `0.1.0-rc.6`.

```sh
npm view @goaskaway/supramark-rn dist-tags --json
npm view @goaskaway/supramark-rn@rc dependencies --json
npm install @goaskaway/supramark-rn@rc @goaskaway/supramark-markdown-native-rn@rc react-native-svg@15.15.3
# DOT / Graphviz needs a direct dependency for native autolinking
npm install @goaskaway/graphviz-anywhere-rn@rc
# Optional native diagrams on RN 0.81+
npm install @goaskaway/supramark-engines@rc @goaskaway/supramark-d2-native-rn@rc @goaskaway/supramark-mermaid-native-rn@rc @goaskaway/supramark-plantuml-native-rn@rc
```

```tsx
import '@goaskaway/supramark-markdown-native-rn';
import '@goaskaway/supramark-mermaid-native-rn'; // only if installed
import { Supramark } from '@goaskaway/supramark-rn';

export function Message({ markdown }: { markdown: string }) {
  return <Supramark markdown={markdown} />;
}
```

| Capability | Requirements |
| --- | --- |
| RN renderer, selection, video, weather and Vison | RN peer range starts at 0.72. Release tests use 0.81.5. Earlier versions including 0.79.6 are outside the tested matrix. |
| DOT / Graphviz, math, ECharts and Vega family | The RN package pulls in the engines. SVG output requires `react-native-svg`. Install Graphviz directly for DOT so the native CLI can discover it. |
| D2, Mermaid and PlantUML | Each native adapter requires RN 0.81+ and a top-level import before rendering. RN 0.79.6 does not satisfy these peers. |

Run `pod install` for iOS or macOS and rebuild the app after native installs.
For Windows, follow the adapter package's source-build guide.

Video, weather and Vison render by default. Pass `containerRenderers` to override
individual cards. Use `onVideoPress` to own playback and `onOpenHtmlPage` to open
HTML. Weather shows labeled demo data. Supply a custom weather renderer for live
data. Maps use `react-native-maps` when installed and show coordinates otherwise.
Pass `codeHighlighter` for syntax highlighting.

## Reserve space for diagrams

Set `config.diagram.height` to reserve a fixed height in dp for each diagram.
The box keeps that height while receiving a streamed fence, rendering the
diagram, showing the SVG or reporting a diagram error.

```tsx
<Supramark
  markdown={markdown}
  config={{ diagram: { height: 300, maxWidth: 800, align: 'center' } }}
/>
```

The SVG fits inside the box with its aspect ratio preserved. The parent width
and optional `maxWidth` still limit the diagram width. Empty space can appear
around a wide or tall drawing. Use `align: 'left'`, `'center'` or `'right'` to
position both the diagram box and its contents horizontally. Alignment also
works with automatic height. Without `align`, the parent positions the box
and the drawing stays centered inside it.

Omit `height` for automatic sizing with the existing 500 dp height cap.
Invalid height values also use automatic sizing.
This React Native option applies to diagram blocks only. Math, images and
disabled diagrams rendered as code keep their existing layout.

## Customize failed diagrams

Use `diagramErrorFallback` to replace a failed diagram with your own React Native
content. For example, a host can localize the message by error code and let the
reader copy the original source.

```tsx
<Supramark
  markdown={markdown}
  diagramErrorFallback={({ engine, source, error }) => (
    <DiagramErrorCard engine={engine} source={source} error={error} />
  )}
/>
```

The callback receives the engine's `code`, `message` and optional `details` in
`error`. Failures without a structured error, including invalid SVG, use
`render_error`. Omit the callback to keep the built-in diagnostic.
Document-level errors still use `errorFallback`.

## Defer offscreen diagram mounting

Pass a stable `viewport` to each Markdown document to delay SVG mounting until
the diagram is within one viewport height above or below the visible area.
The host owns scrolling. It must send the initial visible bounds and update
them on scroll, resize and changes to the document's position in the list.
Use layout points relative to the top of the Markdown root. A negative
`top` is valid. Both bounds must be finite and `bottom` must exceed `top`.

```tsx
import { useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import { createSupramarkViewport, Supramark } from '@goaskaway/supramark-rn';

// The document starts at the top of this scroll view.
export function Article({ markdown }: { markdown: string }) {
  const [viewport] = useState(createSupramarkViewport);
  const offset = useRef(0);

  function sync(top: number, height: number) {
    offset.current = top;
    if (height > 0) viewport.update({ top, bottom: top + height });
  }

  return (
    <ScrollView
      onLayout={({ nativeEvent }) => sync(offset.current, nativeEvent.layout.height)}
      onScroll={({ nativeEvent }) => sync(nativeEvent.contentOffset.y, nativeEvent.layoutMeasurement.height)}
      scrollEventThrottle={16}
    >
      <Supramark markdown={markdown} viewport={viewport} />
    </ScrollView>
  );
}
```

For a row starting at `documentY`, use `top = scrollY - documentY`. Give each
row its own controller and remount it when the document identity changes.
For lists that open at the bottom, send the first range after initial positioning.
Until then, prepared diagrams reserve their normal boxes. The engine, cache,
streaming and error states still run normally. Mounted diagrams stay mounted
when scrolled away. Screen readers and failed layout measurements use eager
mounting. Diagrams inside custom container renderers also mount eagerly because
the host controls their intermediate layout. Omit `viewport` for the default
eager behavior.
