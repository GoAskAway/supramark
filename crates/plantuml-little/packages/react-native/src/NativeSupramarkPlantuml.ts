/**
 * TurboModule spec for SupramarkPlantumlNative (new React Native architecture).
 *
 * Codegen picks this up to emit Objective-C / Java bindings. The
 * `import * as TurboModuleRegistry` form keeps the file harmless when
 * codegen isn't run (e.g. old-arch fallback in `index.ts`).
 */
import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  /** PlantUML source → SVG markup (UTF-8 string). Rejects on parse/render error. */
  render(source: string): Promise<string>;
  renderRestricted(source: string): Promise<string>;
  /** Static version string of the linked libsupramark_plantuml_native. */
  getVersion(): Promise<string>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('SupramarkPlantumlNative');
