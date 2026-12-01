import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export const diagramNativePackages = new Map([
  [
    'crates/d2-little/packages/react-native',
    {
      engine: 'd2',
      label: 'D2',
      module: 'SupramarkD2Native',
      example: 'a -> b',
      wrapperLicense: 'MPL-2.0',
      nativeLicense: 'MPL-2.0',
    },
  ],
  [
    'crates/mermaid-little/packages/react-native',
    {
      engine: 'mermaid',
      label: 'Mermaid',
      module: 'SupramarkMermaidNative',
      example: 'flowchart TD\nA-->B',
      wrapperLicense: 'MIT',
      nativeLicense: 'MIT',
    },
  ],
  [
    'crates/plantuml-little/packages/react-native',
    {
      engine: 'plantuml',
      label: 'PlantUML',
      module: 'SupramarkPlantumlNative',
      example: '@startuml\nAlice -> Bob: hi\n@enduml',
      wrapperLicense: 'MPL-2.0',
      // packages/native/Cargo.toml and UPSTREAM.md select Apache-2.0 for our builds.
      nativeLicense: 'Apache-2.0',
    },
  ],
]);

type DiagramNativePackage = NonNullable<ReturnType<typeof diagramNativePackages.get>>;
type NativeManifest = { name: string; version: string; license?: string; files?: string[] };

export function diagramNativeLicense(info: DiagramNativePackage): string {
  return info.wrapperLicense === info.nativeLicense
    ? info.wrapperLicense
    : `${info.wrapperLicense} AND ${info.nativeLicense}`;
}

export function diagramNativeFiles(info: DiagramNativePackage): string[] {
  return [
    `${info.module}.podspec`,
    `ios/${info.module.replace('Native', 'Module')}.h`,
    `ios/${info.module.replace('Native', 'Module')}.mm`,
    `macos/Frameworks/lib/libsupramark_${info.engine}_native.dylib`,
    `macos/Frameworks/include/supramark_${info.engine}.h`,
    'react-native.config.js',
    'LICENSE',
    `LICENSES/${info.engine}-little.txt`,
  ];
}

export function stageDiagramNativePackage(
  repo: string,
  directory: string,
  stage: string,
  manifest: NativeManifest
): void {
  const info = diagramNativePackages.get(directory);
  if (!info) throw new Error(`Unknown diagram native package: ${directory}`);
  assert.equal(manifest.license, diagramNativeLicense(info));

  // Keep ios/: the macOS pod compiles these shared Objective-C++ sources.
  // Do not expose unsupported mobile/Windows native projects or monorepo scripts.
  manifest.files = (manifest.files ?? []).filter(
    entry => !/^!?(?:android|windows|scripts)(?:\/|$)/.test(entry)
  );
  manifest.files.push('react-native.config.js');
  writeFileSync(
    path.join(stage, 'react-native.config.js'),
    `// macOS CocoaPods also uses platforms.ios for discovery: do not set ios to null.
// The osx-only podspec excludes iOS targets without hiding the pod from macOS.
module.exports = {
  dependency: {
    platforms: {
      android: null,
      windows: null,
    },
  },
};
`
  );
  writeFileSync(
    path.join(stage, `${info.module}.podspec`),
    `# Generated for the macOS-only npm release; source builds retain their own podspec.
require "json"
package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name = "${info.module}"
  s.version = package["version"]
  s.summary = package["description"]
  s.homepage = package["repository"]["url"]
  s.license = package["license"]
  s.authors = package["author"]
  s.source = { :git => package["repository"]["url"], :tag => "v#{s.version}" }
  s.platform = :osx, "11.0"
  s.source_files = "ios/*.{h,m,mm}"
  s.public_header_files = "ios/${info.module.replace('Native', 'Module')}.h"
  s.preserve_paths = "macos/Frameworks/**"
  s.osx.vendored_libraries = "macos/Frameworks/lib/libsupramark_${info.engine}_native.dylib"
${info.engine === 'plantuml' ? '  s.libraries = "c++", "expat", "z"\n' : ''}  s.osx.xcconfig = {
    "HEADER_SEARCH_PATHS" => '"$(PODS_TARGET_SRCROOT)/macos/Frameworks/include"',
    "OTHER_LDFLAGS" => "$(inherited)",
  }
  if respond_to?(:install_modules_dependencies, true)
    install_modules_dependencies(s)
  else
    s.dependency "React-Core"
  end
end
`
  );

  for (const license of new Set([info.wrapperLicense, info.nativeLicense])) {
    cpSync(
      path.join(repo, 'LICENSES', `${license}.txt`),
      path.join(stage, 'LICENSES', `${license}.txt`)
    );
  }
  const upstreamLicense = readFileSync(path.resolve(repo, directory, '../../LICENSE'), 'utf8');
  cpSync(
    path.resolve(repo, directory, '../../LICENSE'),
    path.join(stage, 'LICENSES', `${info.engine}-little.txt`)
  );
  if (info.wrapperLicense === info.nativeLicense) {
    writeFileSync(path.join(stage, 'LICENSE'), upstreamLicense);
    if (info.wrapperLicense === 'MIT') {
      // The reference MIT template has placeholders, not this component's notice.
      writeFileSync(path.join(stage, 'LICENSES/MIT.txt'), upstreamLicense);
    }
  } else {
    writeFileSync(
      path.join(stage, 'LICENSE'),
      [
        `React Native wrapper code: ${info.wrapperLicense}.`,
        `Bundled ${info.engine}-little native library: ${info.nativeLicense}, selected from its upstream multi-license options.`,
        'These licenses apply to separate components; neither component is relicensed.',
        '',
        `--- React Native wrapper (${info.wrapperLicense}) ---`,
        readFileSync(path.join(repo, 'LICENSES', `${info.wrapperLicense}.txt`), 'utf8'),
        '--- Native library upstream license and copyright notices ---',
        upstreamLicense,
      ].join('\n')
    );
  }

  writeFileSync(
    path.join(stage, 'README.md'),
    [
      `# ${manifest.name}`,
      '',
      `React Native native adapter for rendering ${info.label} diagrams to SVG.`,
      '',
      '## Supported platforms',
      '',
      'This release includes macOS arm64 and x86_64 native binaries, headers, and a CocoaPods podspec.',
      'Requires React Native 0.81 or newer. Prebuilt iOS, Android, and Windows binaries are not included.',
      'The macOS-only podspec makes CocoaPods skip iOS targets; Android/Windows autolinking is disabled.',
      'The ios/ directory contains shared sources used by the macOS pod, not an iOS prebuilt framework.',
      '',
      '## macOS usage',
      '',
      'Install the adapter alongside the matching Supramark packages (installation order does not matter):',
      '',
      '```sh',
      `npm install ${manifest.name}@${manifest.version} @goaskaway/supramark-engines@${manifest.version}`,
      '```',
      '',
      'Import it in a macOS-specific app entry point (for example, index.macos.js) before the first diagram render.',
      'The import registers the adapter with the shared RN engine; do not import it on unsupported platforms.',
      'Keep imports at module scope and asynchronous work inside a function so Metro can wrap the module:',
      '',
      '```ts',
      `import '${manifest.name}';`,
      "import { createReactNativeDiagramEngine } from '@goaskaway/supramark-engines/rn';",
      '',
      'async function renderDiagram() {',
      '  const engine = createReactNativeDiagramEngine();',
      `  const result = await engine.render({ engine: '${info.engine}', code: ${JSON.stringify(info.example)} });`,
      '  if (!result.success) throw new Error(result.payload);',
      '  console.log(result.payload); // SVG',
      '}',
      '',
      'void renderDiagram().catch(console.error);',
      '```',
      '',
      'Run `pod install` for the macOS app and rebuild it after installing the package.',
      '',
      '## Building native libraries from source',
      '',
      'For iOS, Android, Windows, or custom native builds, use a clone of the source repository rather than this macOS-only npm package:',
      '',
      `- [${info.label} adapter source-build prerequisites](https://github.com/GoAskAway/supramark/tree/main/${directory}#build-prerequisites-monorepo-dev)`,
      '- [Native build and staging guide](https://github.com/GoAskAway/supramark/blob/main/docs/architecture/native-ffi-blockers.zh.md)',
      '',
      'The staging scripts require the monorepo and are intentionally not shipped in this tarball.',
      'Run them from the source checkout, then consume that source-built adapter with its platform artifacts and autolinking configuration.',
      '',
      '## Licensing',
      '',
      `The React Native wrapper is licensed under ${info.wrapperLicense}. The bundled native library uses ${info.nativeLicense}.`,
      `See LICENSE for the component-specific scope and LICENSES/${info.engine}-little.txt for the original native-library license and copyright notices.`,
      '',
    ].join('\n')
  );
}

export function verifyDiagramNativePackage(directory: string, packageRoot: string): void {
  const info = diagramNativePackages.get(directory);
  if (!info) throw new Error(`Unknown diagram native package: ${directory}`);
  for (const file of diagramNativeFiles(info)) {
    assert.ok(existsSync(path.join(packageRoot, file)), `Missing installed native asset: ${file}`);
  }
  const require = createRequire(import.meta.url);
  const config = require(path.join(packageRoot, 'react-native.config.js'));
  for (const platform of ['android', 'windows']) {
    assert.equal(
      config.dependency?.platforms?.[platform],
      null,
      `${platform} autolinking must be disabled`
    );
    assert.ok(
      !existsSync(path.join(packageRoot, platform)),
      `Unexpected unsupported ${platform} native artifacts`
    );
  }
  assert.ok(
    !existsSync(path.join(packageRoot, 'ios/Frameworks')),
    'Unexpected iOS prebuilt framework'
  );
  for (const platform of ['ios', 'macos']) {
    assert.notEqual(
      config.dependency.platforms[platform],
      null,
      'macOS CocoaPods discovery must remain enabled'
    );
  }
  const podspec = readFileSync(path.join(packageRoot, `${info.module}.podspec`), 'utf8');
  assert.match(podspec, /s\.platform = :osx, "11\.0"/);
  assert.doesNotMatch(podspec, /s\.ios\.|xcframework/);
  const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.license, diagramNativeLicense(info));

  // Scan only known text formats. Native binaries must never be decoded or rewritten.
  for (const entry of readdirSync(packageRoot, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?|json|md|h|m|mm|podspec)$/.test(entry.name)) continue;
    const file = path.join(entry.parentPath, entry.name);
    assert.doesNotMatch(
      readFileSync(file, 'utf8'),
      /@(?:actrium|supramark)\//,
      `Legacy package scope in ${path.relative(packageRoot, file)}`
    );
  }
}
