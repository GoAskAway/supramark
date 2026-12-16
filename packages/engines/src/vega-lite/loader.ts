import type { DiagramRenderFn } from '../types';
import vegaLiteFactory from './index';

type VegaModule = Record<string, unknown>;

export async function loadVegaLiteSvgRender(): Promise<DiagramRenderFn> {
  // The specifier must stay a string literal so
  // Vite/Rollup can split it into a chunk; a `import(variable)` form regresses
  // to a bare specifier on the deployed static site (issue #79).
  const [Vega, VegaLite] = await Promise.all([
    import('vega' as string) as Promise<VegaModule>,
    import('vega-lite' as string) as Promise<VegaModule>,
  ]);

  return vegaLiteFactory([Vega, VegaLite]) as DiagramRenderFn;
}
