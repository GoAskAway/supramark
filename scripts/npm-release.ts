import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import {
  androidSharedLibraryFiles,
  diagramNativeFiles,
  diagramNativeLicense,
  diagramNativePackages,
  stageDiagramNativePackage,
  verifyDiagramNativePackage,
} from './npm-release-native';
import {
  stageWindowsNativePackage,
  verifyWindowsNativePackage,
  windowsNativeFiles,
  windowsNativePackages,
} from './npm-release-windows';

const repo = path.resolve(import.meta.dir, '..');
const windowsArtifacts = path.resolve(process.env.SUPRAMARK_NPM_WINDOWS_DIR ?? path.join(repo, 'target/npm-windows-native'));
const releaseCandidate = process.env.SUPRAMARK_NPM_RC;
if (releaseCandidate !== undefined && !/^[1-9][0-9]*$/.test(releaseCandidate)) {
  throw new Error('SUPRAMARK_NPM_RC must be a positive release candidate number');
}

const selectionPackage = 'packages/renderers/rn-selection';
const selectionMacOSDirectory = 'native/macos';
const androidNativeFiles = new Map([
  [
    'crates/supramark-markdown/packages/react-native',
    [
      'android/src/main/jni/include/supramark_markdown.h',
      ...androidSharedLibraryFiles('libsupramark_markdown_native.so'),
    ],
  ],
  [
    'crates/graphviz-anywhere/packages/react-native',
    [
      'android/src/main/jni/include/graphviz_api.h',
      ...androidSharedLibraryFiles('libgraphviz_api.so'),
    ],
  ],
]);
const iosNativePackages = new Map<string, readonly [string, string, string]>([
  [
    'crates/supramark-markdown/packages/react-native',
    ['SupramarkMarkdown', 'libsupramark_markdown_native.a', 'supramark_markdown.h'],
  ],
  [
    'crates/d2-little/packages/react-native',
    ['SupramarkD2', 'libsupramark_d2_native.a', 'supramark_d2.h'],
  ],
  [
    'crates/mermaid-little/packages/react-native',
    ['SupramarkMermaid', 'libsupramark_mermaid_native.a', 'supramark_mermaid.h'],
  ],
  [
    'crates/plantuml-little/packages/react-native',
    ['SupramarkPlantuml', 'libsupramark_plantuml_native.a', 'supramark_plantuml.h'],
  ],
  [
    'crates/graphviz-anywhere/packages/react-native',
    ['Graphviz', 'libgraphviz_api.a', 'graphviz_api.h'],
  ],
]);

function iosFrameworkFiles(info: readonly string[]): string[] {
  const [framework, library, header] = info;
  const root = `ios/Frameworks/${framework}.xcframework`;
  return [
    `${root}/Info.plist`,
    ...['ios-arm64', 'ios-arm64_x86_64-simulator'].flatMap(slice => [
      `${root}/${slice}/${library}`,
      `${root}/${slice}/Headers/${header}`,
    ]),
  ];
}
const visonRenderer = 'crates/vison/vison-renderers/rn';
const visonCard = 'packages/features/cards/vison';
const packagePaths = [
  'crates/supramark-markdown/packages/web',
  'crates/graphviz-anywhere/packages/web',
  'crates/graphviz-anywhere/packages/react-native',
  'crates/d2-little/packages/web',
  'crates/mermaid-little/packages/web',
  'crates/plantuml-little/packages/web',
  'packages/core',
  'packages/engines',
  selectionPackage,
  'crates/supramark-markdown/packages/react-native',
  ...diagramNativePackages.keys(),
  visonRenderer,
  visonCard,
  'packages/features/containers/video',
  'packages/features/containers/weather',
  'packages/renderers/rn',
];

type Dependencies = Record<string, string>;
type Manifest = {
  name: string;
  version: string;
  description?: string;
  license?: string;
  private?: boolean;
  dependencies?: Dependencies;
  optionalDependencies?: Dependencies;
  peerDependencies?: Dependencies;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  devDependencies?: Dependencies;
  scripts?: Record<string, string>;
  files?: string[];
  main?: string;
  module?: string;
  types?: string;
  source?: string;
  exports?: Record<string, unknown>;
  repository?: { type: string; url: string; directory: string };
  publishConfig?: { access: string; registry: string };
  'react-native'?: string;
};

function readManifest(directory: string): Manifest {
  return JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8')) as Manifest;
}

function publishName(name: string): string {
  if (name.startsWith('@supramark/')) return name.replace('@supramark/', '@goaskaway/supramark-');
  if (name.startsWith('@actrium/')) return name.replace('@actrium/', '@goaskaway/');
  throw new Error(`Unexpected release scope for ${name}`);
}

function publishVersion(version: string): string {
  if (!releaseCandidate) return version;
  const [base, ...prerelease] = version.split('+')[0].split('-');
  if (prerelease.length === 0) return `${base}-rc.${releaseCandidate}`;
  return `${base}-0.rev.${prerelease.join('-')}.rc.${releaseCandidate}`;
}

const packages = packagePaths.map(directory => {
  const manifest = readManifest(path.join(repo, directory));
  if (manifest.private) throw new Error(`Cannot package private workspace ${manifest.name}`);
  return {
    directory,
    manifest,
    name: publishName(manifest.name),
    version: publishVersion(manifest.version),
  };
});
const byWorkspaceName = new Map(packages.map(pkg => [pkg.manifest.name, pkg]));

function publishDependencies(dependencies: Dependencies): Dependencies {
  return Object.fromEntries(
    Object.entries(dependencies).map(([name, range]) => {
      const workspace = byWorkspaceName.get(name);
      if (workspace) return [workspace.name, workspace.version];
      if (/^(workspace:|file:|link:)/.test(range)) {
        throw new Error(`Local dependency ${name}@${range} is missing from the release set`);
      }
      return [name, range];
    })
  );
}

function createPublishManifest(pkg: (typeof packages)[number]): Manifest {
  const manifest = {
    ...pkg.manifest,
    name: pkg.name,
    version: pkg.version,
    repository: {
      type: 'git',
      url: 'https://github.com/GoAskAway/supramark.git',
      directory: pkg.directory,
    },
    publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
  };
  if (pkg.directory === visonCard) {
    // Only the RN runtime is in this release. Keep the workspace Web peer out of npm.
    manifest.peerDependencies = { ...manifest.peerDependencies };
    manifest.peerDependenciesMeta = { ...manifest.peerDependenciesMeta };
    manifest.exports = { ...manifest.exports };
    delete manifest.peerDependencies['@actrium/vison-web'];
    delete manifest.peerDependenciesMeta['@actrium/vison-web'];
    delete manifest.exports['./runtime.web'];
    manifest.dependencies = { ...manifest.dependencies, '@actrium/vison-rn': 'workspace:*' };
    delete manifest.peerDependencies['@actrium/vison-rn'];
    delete manifest.peerDependenciesMeta['@actrium/vison-rn'];
  }
  if (pkg.directory === visonRenderer) {
    // The renderer imports Markdown statically, even for a text-only Vison card.
    const markdown = pkg.manifest.devDependencies?.['react-native-markdown-display'];
    if (!markdown) throw new Error('Vison RN requires react-native-markdown-display');
    manifest.dependencies = { ...manifest.dependencies, 'react-native-markdown-display': markdown };
    manifest.peerDependencies = { ...manifest.peerDependencies };
    delete manifest.peerDependencies['react-native-markdown-display'];
    delete manifest.peerDependenciesMeta;
  }
  delete manifest.scripts;
  delete manifest.devDependencies;
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies'] as const) {
    if (manifest[field]) manifest[field] = publishDependencies(manifest[field]);
  }
  if (manifest.peerDependenciesMeta) {
    manifest.peerDependenciesMeta = Object.fromEntries(
      Object.entries(manifest.peerDependenciesMeta).map(([name, meta]) => [
        byWorkspaceName.get(name)?.name ?? name,
        meta,
      ])
    );
  }
  if (pkg.directory === 'packages/engines') {
    // Metro resolves imports in the lazy engine loaders while building the bundle.
    manifest.dependencies = {
      ...manifest.dependencies,
      ...Object.fromEntries(
        Object.entries(manifest.peerDependencies ?? {}).filter(
          ([name]) => manifest.peerDependenciesMeta?.[name]?.optional
        )
      ),
    };
    delete manifest.peerDependencies;
    delete manifest.peerDependenciesMeta;
  }
  if (pkg.directory.endsWith('/packages/react-native')) {
    // The published RN packages expose the same source files that Codegen reads.
    manifest.main = 'src/index.ts';
    manifest.types = 'src/index.ts';
    manifest['react-native'] = 'src/index.ts';
    delete manifest.module;
  }
  const diagramNative = diagramNativePackages.get(pkg.directory);
  if (diagramNative) {
    if (pkg.manifest.license !== diagramNative.wrapperLicense) {
      throw new Error(`${pkg.name}: wrapper license changed; review native license scoping`);
    }
    // SPDX AND describes separately licensed bundled components, not relicensing.
    manifest.license = diagramNativeLicense(diagramNative);
    // This release verifies RN 0.81's platform-aware CocoaPods autolinking.
    manifest.peerDependencies = { ...manifest.peerDependencies, 'react-native': '>=0.81.0' };
    manifest.description =
      `React Native native adapter that renders ${diagramNative.label} diagrams to SVG. ` +
      'Includes prebuilt native libraries for iOS, macOS, Android, and Windows (x64 and ARM64).';
  }
  return manifest;
}

function rewriteModuleSpecifiers(filename: string, source: string, isSource: boolean): string {
  const parsed = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
  const edits: Array<{ start: number; end: number; value: string }> = [];
  function visit(node: ts.Node): void {
    if (ts.isStringLiteralLike(node)) {
      const original = node.text;
      const [scope, name] = original.split('/');
      const packageName = `${scope}/${name}`;
      const workspace = byWorkspaceName.get(packageName);
      let next = workspace ? workspace.name + original.slice(packageName.length) : original;
      if (isSource && /^\.\.?\//.test(next) && next.endsWith('.js')) {
        const localPath = path.resolve(path.dirname(filename), next);
        const stem = localPath.slice(0, -3);
        // Metro resolves platform-specific TypeScript from extensionless imports.
        if (!existsSync(localPath) && ['.ts', '.tsx'].some(ext => existsSync(stem + ext))) {
          next = next.slice(0, -3);
        }
      }
      if (next !== original) {
        edits.push({
          start: node.getStart(parsed),
          end: node.getEnd(),
          value: JSON.stringify(next),
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(parsed);
  for (const edit of edits.reverse()) {
    source = source.slice(0, edit.start) + edit.value + source.slice(edit.end);
  }
  return source;
}

function rewriteDirectory(directory: string, isSource: boolean): void {
  if (!existsSync(directory)) return;
  for (const file of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !/\.[cm]?[jt]sx?$/.test(file.name)) continue;
    const filename = path.join(file.parentPath, file.name);
    const source = readFileSync(filename, 'utf8');
    const rewritten = rewriteModuleSpecifiers(filename, source, isSource);
    if (source !== rewritten) writeFileSync(filename, rewritten);
  }
}

type Tarball = { name: string; version: string; filename: string };

function pack(output: string): void {
  mkdirSync(output, { recursive: true });
  const staging = mkdtempSync(path.join(tmpdir(), 'supramark-npm-'));
  const tarballs: Tarball[] = [];
  try {
    for (const [index, pkg] of packages.entries()) {
      const source = path.join(repo, pkg.directory);
      const diagramNative = diagramNativePackages.get(pkg.directory);
      const iosNative = iosNativePackages.get(pkg.directory);
      const frameworkName = iosNative ? `${iosNative[0]}.xcframework` : null;
      const windowsNative = windowsNativePackages.get(pkg.directory);
      const stage = path.join(staging, String(index));
      mkdirSync(stage);
      for (const entry of [
        'src',
        'dist',
        'ios',
        'macos',
        'android',
        'windows',
        'react-native.config.js',
      ]) {
        if (windowsNative && entry === 'windows') continue;
        const input = path.join(source, entry);
        if (existsSync(input)) {
          cpSync(input, path.join(stage, entry), {
            recursive: true,
            filter: filename =>
              !frameworkName || filename !== path.join(source, 'ios/Frameworks', frameworkName),
          });
        }
      }
      if (frameworkName) {
        execFileSync('python3', [
          path.join(repo, 'scripts/npm-release-ios-framework.py'),
          path.join(source, 'ios/Frameworks', frameworkName),
          path.join(stage, 'ios/Frameworks', frameworkName),
        ]);
      }
      for (const entry of readdirSync(source)) {
        if (/\.podspec$|^README|^LICEN[CS]E/i.test(entry)) {
          cpSync(path.join(source, entry), path.join(stage, entry), { recursive: true });
        }
      }
      if (pkg.directory === visonRenderer) {
        // The upstream entry imports two files outside src. Preserve the relative
        // layout inside the published package and include the original MIT notice.
        const sourceRoot = path.join(stage, 'src');
        cpSync(path.join(source, 'VisonRNRenderer.tsx'), path.join(sourceRoot, 'rn/VisonRNRenderer.tsx'));
        cpSync(path.join(source, '../shared/types.ts'), path.join(sourceRoot, 'shared/types.ts'));
        cpSync(path.join(repo, 'crates/vison/LICENSE'), path.join(stage, 'LICENSE'));
        writeFileSync(path.join(sourceRoot, 'index.ts'), [
          "export { VisonRNRenderer } from './rn/VisonRNRenderer';",
          "export type { VisonComponent, ComponentType } from './shared/types';",
        ].join('\n') + '\n');
      }
      if (pkg.directory === visonCard) {
        rmSync(path.join(stage, 'src/runtime.web.tsx'));
      }
      if (!existsSync(path.join(stage, 'LICENSE')))
        cpSync(path.join(repo, 'LICENSE'), path.join(stage, 'LICENSE'));
      if (diagramNative) {
        mkdirSync(path.join(stage, 'LICENSES'), { recursive: true });
      } else {
        cpSync(path.join(repo, 'LICENSES'), path.join(stage, 'LICENSES'), { recursive: true });
      }
      const manifest = createPublishManifest(pkg);
      manifest.files ??= ['src', 'dist', '!**/__tests__', '!**/*.test.*', '!**/*.spec.*'];
      manifest.files = [...manifest.files, 'LICENSES'];
      if (pkg.directory === selectionPackage) {
        cpSync(
          path.join(source, selectionMacOSDirectory),
          path.join(stage, selectionMacOSDirectory),
          {
            recursive: true,
          }
        );
        manifest.files.push(selectionMacOSDirectory);
      }
      if (pkg.directory.endsWith('/packages/web') && manifest.exports) {
        // Keep Web-only Wasm imports out of the native bundle.
        manifest.exports = {
          ...manifest.exports,
          '.': {
            'react-native': './dist/native.js',
            ...(manifest.exports['.'] as Record<string, unknown>),
          },
        };
        writeFileSync(path.join(stage, 'dist/native.js'), 'export {};\n');
      }
      if (pkg.directory === 'packages/core') {
        // Both public RN entry points share one registry, and Metro selects the native loader.
        cpSync(
          path.join(stage, 'src/plugin-loader-rn.ts'),
          path.join(stage, 'src/plugin-loader.native.ts')
        );
      }
      if (pkg.directory === 'crates/supramark-markdown/packages/web') {
        // wasm-pack's Node target emits CommonJS inside an ESM package.
        writeFileSync(path.join(stage, 'dist/node-wasm/package.json'), '{"type":"commonjs"}\n');
      }
      rewriteDirectory(path.join(stage, 'src'), true);
      rewriteDirectory(path.join(stage, 'dist'), false);
      if (diagramNative) {
        const entry = path.join(stage, 'src/index.ts');
        const source = readFileSync(entry, 'utf8')
          .replaceAll(pkg.manifest.name, pkg.name)
          .replaceAll('@supramark/engines', '@goaskaway/supramark-engines');
        writeFileSync(entry, source);
        stageDiagramNativePackage(repo, pkg.directory, stage, manifest);
      }
      if (windowsNative) stageWindowsNativePackage(repo, windowsArtifacts, pkg.directory, stage, manifest);
      writeFileSync(path.join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');
      if (diagramNative) verifyDiagramNativePackage(pkg.directory, stage);
      if (windowsNative) verifyWindowsNativePackage(pkg.directory, stage);

      const result = execFileSync(
        'npm',
        ['pack', '--ignore-scripts', '--json', '--pack-destination', output],
        {
          cwd: stage,
          encoding: 'utf8',
        }
      );
      const [packed] = JSON.parse(result) as Array<Tarball & { files: Array<{ path: string }> }>;
      const files = new Set(packed.files.map(file => file.path));
      for (const entry of Object.values({
        main: manifest.main,
        types: manifest.types,
        'react-native': manifest['react-native'],
      })) {
        if (entry && !files.has(entry.replace(/^\.\//, ''))) {
          throw new Error(`${manifest.name}: missing entry point ${entry} in tarball`);
        }
      }
      if (pkg.directory.endsWith('/packages/react-native')) {
        execFileSync(
          'node',
          ['scripts/verify-macos-native-packages.js', '--package-root', source],
          {
            cwd: repo,
            stdio: 'inherit',
          }
        );
        for (const entry of readdirSync(stage).filter(file => file.endsWith('.podspec'))) {
          if (!files.has(entry)) throw new Error(`${manifest.name}: missing ${entry} in tarball`);
        }
        if (![...files].some(file => /^macos\/Frameworks\/lib\/.*\.dylib$/.test(file))) {
          throw new Error(`${manifest.name}: missing macOS dylib in tarball`);
        }
        if (![...files].some(file => /^macos\/Frameworks\/include\/.*\.h$/.test(file))) {
          throw new Error(`${manifest.name}: missing macOS header in tarball`);
        }
      }
      if (iosNative) {
        for (const file of iosFrameworkFiles(iosNative)) {
          if (!files.has(file)) throw new Error(`${manifest.name}: missing ${file} in tarball`);
        }
      }
      for (const file of androidNativeFiles.get(pkg.directory) ?? []) {
        if (!files.has(file)) throw new Error(`${manifest.name}: missing ${file} in tarball`);
      }
      if (
        pkg.directory.endsWith('/packages/web') &&
        ![...files].some(file => file.endsWith('.wasm'))
      ) {
        throw new Error(`${manifest.name}: missing Wasm binary in tarball`);
      }
      if (diagramNative) {
        for (const file of diagramNativeFiles(diagramNative)) {
          if (!files.has(file)) throw new Error(`${manifest.name}: missing ${file} in tarball`);
        }
        for (const file of files) {
          if (/^scripts(?:\/|$)/.test(file)) {
            throw new Error(`${manifest.name}: unsupported native artifact in tarball: ${file}`);
          }
        }
      }
      if (windowsNative) {
        for (const file of windowsNativeFiles(windowsNative)) {
          if (!files.has(file)) throw new Error(`${manifest.name}: missing ${file} in tarball`);
        }
      }
      tarballs.push({ name: packed.name, version: packed.version, filename: packed.filename });
      console.log(`Packed ${packed.name}@${packed.version}`);
    }
    writeFileSync(path.join(output, 'packages.json'), JSON.stringify(tarballs, null, 2) + '\n');
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function verify(output: string): void {
  const tarballs = JSON.parse(
    readFileSync(path.join(output, 'packages.json'), 'utf8')
  ) as Tarball[];
  const fixture = realpathSync(mkdtempSync(path.join(tmpdir(), 'supramark-npm-consumer-')));
  try {
    const dependencies = {
      ...Object.fromEntries(
        tarballs.map(tarball => [tarball.name, `file:${path.join(output, tarball.filename)}`])
      ),
      '@react-native/metro-config': '0.81.5',
      '@react-native-community/cli-config': '20.0.2',
      '@react-native-community/cli-platform-ios': '20.0.2',
      '@react-native-community/cli-platform-android': '20.0.2',
      react: '19.1.0',
      'react-test-renderer': '19.1.0',
      'react-native': '0.81.5',
      'react-native-svg': '15.15.3',
    };
    writeFileSync(
      path.join(fixture, 'package.json'),
      JSON.stringify({ name: 'supramark-release-consumer', private: true, dependencies })
    );
    writeFileSync(
      path.join(fixture, 'index.js'),
      [
        "import '@goaskaway/supramark-markdown-native-rn';",
        "import '@goaskaway/supramark-d2-native-rn';",
        "import '@goaskaway/supramark-mermaid-native-rn';",
        "import '@goaskaway/supramark-plantuml-native-rn';",
        "import { parse } from '@goaskaway/supramark-core/rn';",
        "import { Supramark } from '@goaskaway/supramark-rn';",
        'export { parse, Supramark };',
      ].join('\n')
    );
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], {
      cwd: fixture,
      stdio: 'inherit',
    });
    const selectionPod = path.join(
      fixture,
      'node_modules/@goaskaway/supramark-rn-selection',
      selectionMacOSDirectory
    );
    const selectionPodspec = 'SupramarkSelectionMetrics.podspec';
    for (const file of [
      selectionPodspec,
      'SupramarkSelectionMetrics.mm',
      'SupramarkTextGeometry.h',
      'SupramarkTextGeometry.mm',
    ]) {
      if (!existsSync(path.join(selectionPod, file))) {
        throw new Error(`The installed macOS selection pod is missing ${file}`);
      }
    }
    execFileSync('ruby', ['-c', path.join(selectionPod, selectionPodspec)], { stdio: 'inherit' });
    for (const pkg of packages.filter(pkg => pkg.directory.endsWith('/packages/react-native'))) {
      execFileSync(
        'node',
        [
          path.join(repo, 'scripts/verify-macos-native-packages.js'),
          '--package-root',
          path.join(fixture, 'node_modules', pkg.name),
        ],
        { stdio: 'inherit' }
      );
      const iosNative = iosNativePackages.get(pkg.directory);
      if (iosNative) {
        const installed = path.join(fixture, 'node_modules', pkg.name);
        for (const file of iosFrameworkFiles(iosNative)) {
          if (!existsSync(path.join(installed, file))) {
            throw new Error(`${pkg.name}: missing installed iOS asset ${file}`);
          }
        }
        const root = path.join(installed, 'ios/Frameworks', `${iosNative[0]}.xcframework`);
        for (const [slice, required] of [
          ['ios-arm64', ['arm64']],
          ['ios-arm64_x86_64-simulator', ['arm64', 'x86_64']],
        ] as const) {
          const binary = path.join(root, slice, iosNative[1]);
          const arches = execFileSync('lipo', ['-archs', binary], { encoding: 'utf8' })
            .trim()
            .split(/\s+/);
          for (const arch of required) {
            if (!arches.includes(arch))
              throw new Error(`${pkg.name}: ${binary} is missing ${arch}`);
          }
        }
      }
    }
    for (const directory of windowsNativePackages.keys()) {
      const pkg = packages.find(pkg => pkg.directory === directory)!;
      verifyWindowsNativePackage(directory, path.join(fixture, 'node_modules', pkg.name));
    }
    for (const [directory, info] of diagramNativePackages) {
      const pkg = packages.find(pkg => pkg.directory === directory)!;
      const installed = path.join(fixture, 'node_modules', pkg.name);
      verifyDiagramNativePackage(directory, installed);
      const notice = readFileSync(path.join(installed, 'LICENSES', `${info.engine}-little.txt`));
      if (!notice.equals(readFileSync(path.resolve(repo, directory, '../../LICENSE')))) {
        throw new Error(`${pkg.name}: original native license/copyright notice changed`);
      }
      const podspec = path.join(installed, `${info.module}.podspec`);
      execFileSync('ruby', ['-c', podspec], { stdio: 'inherit' });
      // RN macOS CocoaPods uses platforms.ios to find pods, then checks the
      // podspec's supported platforms. Disabling ios discovery would break macOS.
      const spec = JSON.parse(execFileSync('pod', ['ipc', 'spec', podspec], { encoding: 'utf8' }));
      if (spec.platforms?.ios !== '15.1' || spec.platforms?.osx !== '11.0') {
        throw new Error(`${pkg.name}: the published pod must support iOS and macOS`);
      }
      const readme = readFileSync(path.join(installed, 'README.md'), 'utf8');
      const example = readme.match(/```ts\n([\s\S]*?)\n```/)?.[1];
      if (!example) throw new Error(`${pkg.name}: missing runnable README example`);
      writeFileSync(path.join(fixture, `readme-${info.engine}.js`), example);
      writeFileSync(
        path.join(fixture, 'index.js'),
        readFileSync(path.join(fixture, 'index.js'), 'utf8') +
          `\nimport './readme-${info.engine}';\n`
      );
    }
    writeFileSync(
      path.join(fixture, 'autolinking.cjs'),
      `const assert = require('node:assert/strict');
const path = require('node:path');
const loadConfig = require('@react-native-community/cli-config').default;
const config = loadConfig({ projectRoot: __dirname });
const names = ${JSON.stringify([...diagramNativePackages.values()].map(info => `@goaskaway/supramark-${info.engine}-native-rn`))};
for (const name of names) {
  const platforms = config.dependencies[name].platforms;
  assert.equal(platforms.android?.sourceDir, path.join(__dirname, 'node_modules', name, 'android'));
  assert.ok(platforms.android?.packageInstance, name + ': missing Android package registration');
  assert.ok(platforms.ios?.podspecPath, name + ': macOS CocoaPods must still discover the pod');
  assert.equal(path.dirname(platforms.ios.podspecPath), path.join(__dirname, 'node_modules', name));
}
require('node:fs').writeFileSync(path.join(__dirname, 'autolinking.json'), JSON.stringify({
  reactNativePath: config.reactNativePath,
  project: { ios: { sourceDir: __dirname } },
  dependencies: Object.fromEntries(names.map(name => [name, config.dependencies[name]])),
}));
console.log('Verified installed Android autolinking and macOS pod discovery');
`
    );
    execFileSync('node', ['autolinking.cjs'], { cwd: fixture, stdio: 'inherit' });
    // Evaluate the real CocoaPods discovery path without resolving/building an app.
    // Both RN and RN macOS read platforms.ios, then filter using the podspec.
    writeFileSync(
      path.join(fixture, 'Podfile'),
      `require_relative 'node_modules/react-native/scripts/cocoapods/autolinking'
config_command = ['node', '-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1], "utf8"))', File.join(__dir__, 'autolinking.json')]
expected = JSON.parse(File.read(File.join(__dir__, 'autolinking.json')))['dependencies'].keys.sort

target 'SupportedIOS' do
  platform :ios, '15.1'
  found = list_native_modules!(config_command)[:ios_packages].map { |package| package[:name] }.sort
  raise 'iOS must discover all three installed diagram pods' unless found == expected
end

target 'SupportedMacOS' do
  platform :osx, '11.0'
  found = list_native_modules!(config_command)[:ios_packages].map { |package| package[:name] }.sort
  raise 'macOS must discover all three installed diagram pods' unless found == expected
end
`
    );
    execFileSync('pod', ['ipc', 'podfile', path.join(fixture, 'Podfile')], {
      cwd: fixture,
      encoding: 'utf8',
    });
    console.log('Verified CocoaPods discovers all three diagram pods on iOS and macOS');
    execFileSync(
      'node',
      [
        '--input-type=module',
        '--eval',
        `import { parse } from '@goaskaway/supramark-markdown-web/node';
const ast = parse('# Supramark release smoke test');
if (ast.children[0]?.type !== 'heading') throw new Error('Unexpected Node Markdown output');
`,
      ],
      { cwd: fixture, stdio: 'inherit' }
    );
    writeFileSync(
      path.join(fixture, 'bundle.cjs'),
      `const { getDefaultConfig } = require('@react-native/metro-config');
const { runBuild } = require('metro');
const config = getDefaultConfig(__dirname);
config.projectRoot = __dirname;
config.watchFolders = [__dirname];
config.resolver.useWatchman = false;
config.maxWorkers = 2;
const platform = process.argv[2];
runBuild(config, { entry: 'index.js', platform, dev: false, minify: false, out: platform + '.bundle' })
  .catch(error => { console.error(error); process.exitCode = 1; });
`
    );
    for (const platform of ['ios', 'android']) {
      execFileSync('node', ['bundle.cjs', platform], { cwd: fixture, stdio: 'inherit' });
      const bundle = readFileSync(path.join(fixture, `${platform}.bundle.js`), 'utf8');
      // Parse the synchronous Metro wrappers, including the generated README examples.
      new Function(bundle);
      for (const marker of [
        'RN runtime requires native markdown parser adapter.',
        ...[...diagramNativePackages.values()].map(info => info.module),
      ]) {
        if (!bundle.includes(marker)) {
          throw new Error(`The Metro smoke bundle for ${platform} is missing ${marker}`);
        }
      }
    }
    writeFileSync(
      path.join(fixture, 'native-registry.test.js'),
      `import { expect, mock, test } from 'bun:test';

const calls = [];
const nativeModule = engine => ({
  render: async source => {
    calls.push([engine, source]);
    return '<svg data-engine="' + engine + '"></svg>';
  },
  getVersion: async () => 'test',
});
mock.module('react-native', () => ({
  NativeModules: {
    SupramarkD2Native: nativeModule('d2'),
    SupramarkMermaidNative: nativeModule('mermaid'),
    SupramarkPlantumlNative: nativeModule('plantuml'),
  },
  Platform: { select: options => options.macos ?? options.default },
  TurboModuleRegistry: { getEnforcing() { throw new Error('Use the bridge in this test'); } },
}));

const { createReactNativeDiagramEngine, listNativeEngines } =
  await import('@goaskaway/supramark-engines/rn');
await import('@goaskaway/supramark-d2-native-rn');
await import('@goaskaway/supramark-mermaid-native-rn');
await import('@goaskaway/supramark-plantuml-native-rn');

test('published adapters register with the renderer engine', async () => {
  expect(listNativeEngines().sort()).toEqual(['d2', 'mermaid', 'plantuml']);
  const engine = createReactNativeDiagramEngine();
  for (const name of ['d2', 'mermaid', 'plantuml']) {
    const result = await engine.render({ engine: name, code: 'test source' });
    expect(result.success).toBe(true);
    expect(result.payload).toBe('<svg data-engine="' + name + '"></svg>');
  }
  expect(calls).toEqual([
    ['d2', 'test source'],
    ['mermaid', 'test source'],
    ['plantuml', 'test source'],
  ]);
});
`
    );
    execFileSync('bun', ['test', 'native-registry.test.js'], { cwd: fixture, stdio: 'inherit' });
    cpSync(
      path.join(repo, 'packages/renderers/rn/__tests__/support/mock-react-native.ts'),
      path.join(fixture, 'mock-react-native.ts')
    );
    cpSync(path.join(repo, 'scripts/npm-release-consumer.mjs'), path.join(fixture, 'consumer.test.js'));
    execFileSync('bun', ['test', 'consumer.test.js'], { cwd: fixture, stdio: 'inherit' });
    console.log('Installed tarballs and verified the React Native Markdown and diagram bundle');
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

const [command, output] = process.argv.slice(2);
if (command === 'plan' && !output) {
  for (const pkg of packages) {
    const manifest = createPublishManifest(pkg);
    console.log(`${manifest.name}@${manifest.version}`);
  }
} else if (command === 'pack' && output) {
  pack(path.resolve(output));
} else if (command === 'verify' && output) {
  verify(path.resolve(output));
} else {
  throw new Error('Usage: bun scripts/npm-release.ts plan | pack <directory> | verify <directory>');
}
