import assert from 'node:assert/strict';
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Graphviz is statically linked into the PlantUML dylib, and our build applies
// one local patch to that pinned revision. Redistributing the binary therefore
// needs the EPL-2.0 text plus a notice describing the modification and how to
// obtain the corresponding source (EPL-2.0 section 3.1). The selftest asserts
// these constants against the build inputs so the notices cannot drift.
export type BundledComponent = {
  name: string;
  label: string;
  version: string;
  revision: string;
  license: string;
  source: string;
  homepage: string;
  patch: string;
};

export const graphviz: BundledComponent = {
  name: 'graphviz',
  label: 'Graphviz',
  version: '14.1.5',
  revision: '281ac389771fee9357bb40201ccf680a3d9d97d4',
  license: 'EPL-2.0',
  source: 'https://gitlab.com/graphviz/graphviz',
  homepage: 'https://graphviz.org',
  patch: 'crates/graphviz-anywhere/patches/0001-dotgen-dotsplines-rank-guards.patch',
};

export type DiagramNativePackage = {
  engine: string;
  label: string;
  module: string;
  example: string;
  wrapperLicense: string;
  nativeLicense: string;
  bundled?: BundledComponent;
};

export const diagramNativePackages = new Map<string, DiagramNativePackage>([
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
      bundled: graphviz,
    },
  ],
]);

type NativeManifest = { name: string; version: string; license?: string; files?: string[] };
const androidAbis = ['arm64-v8a', 'armeabi-v7a', 'x86_64', 'x86'];
const expatNotice = 'LICENSES/expat-MIT.txt';

export function diagramNativeLicense(info: DiagramNativePackage): string {
  const licenses = [info.wrapperLicense, info.nativeLicense];
  if (info.bundled) licenses.push(info.bundled.license, 'MIT');
  return [...new Set(licenses)].join(' AND ');
}

export function diagramNativeFiles(info: DiagramNativePackage): string[] {
  const androidMain = 'android/src/main';
  const androidJava = `${androidMain}/java/com/supramark/${info.engine}native`;
  return [
    `${info.module}.podspec`,
    `ios/${info.module.replace('Native', 'Module')}.h`,
    `ios/${info.module.replace('Native', 'Module')}.mm`,
    `macos/Frameworks/lib/libsupramark_${info.engine}_native.dylib`,
    `macos/Frameworks/include/supramark_${info.engine}.h`,
    'android/build.gradle',
    `${androidMain}/CMakeLists.txt`,
    `${androidMain}/jni/include/supramark_${info.engine}.h`,
    `${androidMain}/jni/supramark_${info.engine}_jni.c`,
    `${androidJava}/${info.module.replace('Native', 'Module')}.java`,
    `${androidJava}/${info.module.replace('Native', 'Package')}.java`,
    ...androidAbis.map(
      abi => `${androidMain}/jniLibs/${abi}/libsupramark_${info.engine}_native.so`
    ),
    ...(info.bundled
      ? androidAbis.map(abi => `${androidMain}/jniLibs/${abi}/libsupramark_plantuml_graphviz.so`)
      : []),
    'react-native.config.js',
    'LICENSE',
    `LICENSES/${info.engine}-little.txt`,
    ...(info.bundled
      ? [
          `LICENSES/${info.bundled.name}-${info.bundled.license}.txt`,
          `LICENSES/${info.bundled.name}-NOTICE.txt`,
          expatNotice,
        ]
      : []),
  ];
}

// EPL-2.0 section 3.1 requires the distributed binary to come with a statement
// that the corresponding source is available and how to obtain it.
function bundledNotice(info: DiagramNativePackage): string {
  const bundled = info.bundled!;
  return `Bundled ${bundled.label} component of ${info.engine}-little
=================================================

${bundled.label} ${bundled.version} is statically linked into
libsupramark_${info.engine}_native.dylib on macOS and ships as
libsupramark_plantuml_graphviz.so on Android. Both builds apply one local patch
to the pinned upstream revision before linking.

The Android library statically links Expat for HTML labels. See expat-MIT.txt
for Expat's license and copyright notice.

Project:   ${bundled.label} (${bundled.homepage})
Version:   ${bundled.version}
Upstream:  ${bundled.source}
Revision:  ${bundled.revision}
License:   Eclipse Public License 2.0 (${bundled.license});
           see ${bundled.name}-${bundled.license}.txt
Patch:     ${path.basename(bundled.patch)} (lib/dotgen/dotsplines.c)

Corresponding source (EPL-2.0 section 3.1)
------------------------------------------

The source for the ${bundled.label} code in this package is the upstream
revision above with that one patch applied, available under ${bundled.license}.
To obtain it:

  git clone ${bundled.source}.git graphviz
  git -C graphviz checkout ${bundled.revision}
  # SRC is a clone of https://github.com/GoAskAway/supramark
  git -C graphviz apply "\${SRC}/${bundled.patch}"

The Supramark source repository carries both build recipes in
scripts/build-macos-xcframeworks.sh and scripts/build-android-diagram-native.sh.
`;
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
  // Omit the unsupported Windows project and monorepo scripts.
  manifest.files = (manifest.files ?? []).filter(
    entry => !/^!?(?:windows|scripts)(?:\/|$)/.test(entry)
  );
  manifest.files.push('react-native.config.js');
  writeFileSync(
    path.join(stage, 'react-native.config.js'),
    `// macOS CocoaPods also uses platforms.ios for discovery: do not set ios to null.
// The osx-only podspec excludes iOS targets without hiding the pod from macOS.
module.exports = {
  dependency: {
    platforms: {
      windows: null,
    },
  },
};
`
  );
  writeFileSync(
    path.join(stage, `${info.module}.podspec`),
    `# Generated for the macOS CocoaPods target; source builds retain their own podspec.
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
  if (info.bundled) {
    cpSync(path.join(repo, 'crates/graphviz-anywhere', expatNotice), path.join(stage, expatNotice));
    cpSync(
      path.join(repo, 'LICENSES', `${info.bundled.license}.txt`),
      path.join(stage, 'LICENSES', `${info.bundled.name}-${info.bundled.license}.txt`)
    );
    writeFileSync(
      path.join(stage, 'LICENSES', `${info.bundled.name}-NOTICE.txt`),
      bundledNotice(info)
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
        ...(info.bundled
          ? [
              `Bundled ${info.bundled.label} library: ${info.bundled.license}. See LICENSES/${info.bundled.name}-NOTICE.txt for the pinned revision and corresponding source.`,
              `Bundled Android Expat library: MIT. See ${expatNotice}.`,
            ]
          : []),
        'These licenses apply to separate components; no component is relicensed.',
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
      `Android prebuilt libraries are included for ${androidAbis.join(', ')}.`,
      'Requires React Native 0.81 or newer.',
      '',
      '## Usage on macOS and Android',
      '',
      'Install the adapter alongside the matching Supramark packages (installation order does not matter):',
      '',
      '```sh',
      `npm install ${manifest.name}@${manifest.version} @goaskaway/supramark-engines@${manifest.version}`,
      '```',
      '',
      'Import it before the first diagram render in your macOS and Android app entry points.',
      'The import registers the adapter with the shared React Native engine.',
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
      'Run `pod install` on macOS. Rebuild the app after installation to link the native adapter.',
      '',
      '## Building native libraries from source',
      '',
      'Build from the source checkout for iOS, Windows, or custom native builds.',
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
      ...(info.bundled
        ? [
            `The ${info.bundled.label} code bundled on macOS and Android is licensed under ${info.bundled.license}.`,
            `LICENSES/${info.bundled.name}-NOTICE.txt records the pinned revision, the local patch, and how to obtain the corresponding source.`,
            `See ${expatNotice} for the Expat library linked into the Android Graphviz binary.`,
          ]
        : []),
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
  assert.equal(config.dependency?.platforms?.windows, null, 'Windows autolinking must be disabled');
  assert.ok(!existsSync(path.join(packageRoot, 'windows')), 'Unexpected Windows native artifacts');
  assert.ok(
    !existsSync(path.join(packageRoot, 'ios/Frameworks')),
    'Unexpected iOS prebuilt framework'
  );
  for (const platform of ['android', 'ios', 'macos']) {
    assert.notEqual(
      config.dependency.platforms[platform],
      null,
      `${platform} discovery must remain enabled`
    );
  }
  const podspec = readFileSync(path.join(packageRoot, `${info.module}.podspec`), 'utf8');
  assert.match(podspec, /s\.platform = :osx, "11\.0"/);
  assert.doesNotMatch(podspec, /s\.ios\.|xcframework/);
  const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.license, diagramNativeLicense(info));
  if (info.bundled) {
    const componentLicense = readFileSync(
      path.join(packageRoot, 'LICENSES', `${info.bundled.name}-${info.bundled.license}.txt`),
      'utf8'
    );
    assert.match(componentLicense, /^Eclipse Public License - v 2\.0/);
    assert.match(componentLicense, /3\. REQUIREMENTS/);
    assert.match(componentLicense, /accurate notices of copyright ownership\.\s*$/);
    const notice = readFileSync(
      path.join(packageRoot, 'LICENSES', `${info.bundled.name}-NOTICE.txt`),
      'utf8'
    );
    for (const required of [
      info.bundled.version,
      info.bundled.revision,
      info.bundled.source,
      info.bundled.patch,
      'EPL-2.0 section 3.1',
    ]) {
      assert.ok(notice.includes(required), `${info.engine}: notice must document ${required}`);
    }
  }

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
