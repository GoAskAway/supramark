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
