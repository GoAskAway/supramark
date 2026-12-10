import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const reactNativeVersion = '0.81.5';
const frameworks = [
  ['@goaskaway/supramark-markdown-native-rn', 'SupramarkMarkdown'],
  ['@goaskaway/supramark-d2-native-rn', 'SupramarkD2'],
  ['@goaskaway/supramark-mermaid-native-rn', 'SupramarkMermaid'],
  ['@goaskaway/supramark-plantuml-native-rn', 'SupramarkPlantuml'],
  ['@goaskaway/graphviz-anywhere-rn', 'Graphviz'],
];

function run(command, args, cwd) {
  execFileSync(command, args, { cwd, stdio: 'inherit' });
}

function verifyFrameworks(fixture) {
  for (const [name, framework] of frameworks) {
    const root = path.join(
      fixture,
      'node_modules',
      name,
      'ios/Frameworks',
      `${framework}.xcframework`
    );
    const plist = JSON.parse(
      execFileSync('plutil', ['-convert', 'json', '-o', '-', path.join(root, 'Info.plist')], {
        encoding: 'utf8',
      })
    );
    assert.equal(plist.AvailableLibraries.length, 2, `${name}: unexpected XCFramework slices`);
    assert.ok(
      plist.AvailableLibraries.every(item => item.SupportedPlatform === 'ios'),
      `${name}: XCFramework contains a non-iOS slice`
    );
    const sliceDirectories = readdirSync(root, { withFileTypes: true })
      .filter(item => item.isDirectory())
      .map(item => item.name)
      .sort();
    assert.deepEqual(
      sliceDirectories,
      plist.AvailableLibraries.map(item => item.LibraryIdentifier).sort(),
      `${name}: XCFramework directories disagree with Info.plist`
    );
    for (const [variant, required] of [
      ['device', ['arm64']],
      ['simulator', ['arm64', 'x86_64']],
    ]) {
      const entry = plist.AvailableLibraries.find(
        item =>
          item.SupportedPlatform === 'ios' &&
          (variant === 'simulator'
            ? item.SupportedPlatformVariant === 'simulator'
            : !item.SupportedPlatformVariant)
      );
      assert.ok(entry, `${name}: missing iOS ${variant} slice`);
      const library = path.join(root, entry.LibraryIdentifier, entry.LibraryPath);
      const architectures = execFileSync('lipo', ['-archs', library], { encoding: 'utf8' })
        .trim()
        .split(/\s+/);
      for (const arch of required) {
        assert.ok(
          entry.SupportedArchitectures.includes(arch) && architectures.includes(arch),
          `${name}: ${variant} missing ${arch}`
        );
      }
      assert.ok(entry.HeadersPath, `${name}: missing ${variant} headers`);
      assert.ok(
        readdirSync(path.join(root, entry.LibraryIdentifier, entry.HeadersPath)).some(file =>
          file.endsWith('.h')
        ),
        `${name}: empty ${variant} headers`
      );
    }
  }
}

function build(tarballDirectory, fixture) {
  const tarballs = JSON.parse(readFileSync(path.join(tarballDirectory, 'packages.json'), 'utf8'));
  const dependencies = Object.fromEntries(
    tarballs.map(entry => [entry.name, `file:${path.join(tarballDirectory, entry.filename)}`])
  );
  for (const [name] of frameworks)
    assert.ok(dependencies[name], `Missing ${name} from release manifest`);
  mkdirSync(fixture);
  const [template] = JSON.parse(
    execFileSync(
      'npm',
      [
        'pack',
        `@react-native-community/template@${reactNativeVersion}`,
        '--ignore-scripts',
        '--json',
      ],
      { cwd: fixture, encoding: 'utf8' }
    )
  );
  const archive = path.join(fixture, template.filename);
  run('tar', ['-xzf', archive, '-C', fixture, '--strip-components=2', 'package/template'], fixture);
  rmSync(archive);
  const manifestPath = path.join(fixture, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.dependencies = {
    ...manifest.dependencies,
    'react-native': reactNativeVersion,
    ...dependencies,
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  writeFileSync(
    path.join(fixture, 'index.js'),
    `import React from 'react';\nimport { AppRegistry, Text } from 'react-native';\nimport { name } from './app.json';\nimport '@goaskaway/supramark-markdown-native-rn';\nimport '@goaskaway/supramark-d2-native-rn';\nimport '@goaskaway/supramark-mermaid-native-rn';\nimport '@goaskaway/supramark-plantuml-native-rn';\nAppRegistry.registerComponent(name, () => () => React.createElement(Text, null, 'Native adapters linked'));\n`
  );
  run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], fixture);
  verifyFrameworks(fixture);
  const ios = path.join(fixture, 'ios');
  run('pod', ['install'], ios);
  const podLock = readFileSync(path.join(ios, 'Podfile.lock'), 'utf8');
  for (const pod of [
    'SupramarkMarkdownNative',
    'SupramarkD2Native',
    'SupramarkMermaidNative',
    'SupramarkPlantumlNative',
    'GraphvizNative',
  ]) {
    assert.match(podLock, new RegExp(`^  - ${pod}(?:[ /(:]|$)`, 'm'), `${pod} was not autolinked`);
  }
  const workspaces = readdirSync(ios).filter(name => name.endsWith('.xcworkspace'));
  assert.equal(workspaces.length, 1, 'Expected exactly one iOS workspace');
  const project = readdirSync(ios).filter(name => name.endsWith('.xcodeproj'));
  assert.equal(project.length, 1, 'Expected exactly one iOS project');
  const scheme = project[0].replace(/\.xcodeproj$/, '');
  for (const destination of ['generic/platform=iOS Simulator', 'generic/platform=iOS']) {
    run(
      'xcodebuild',
      [
        '-workspace',
        workspaces[0],
        '-scheme',
        scheme,
        '-configuration',
        'Release',
        '-destination',
        destination,
        '-derivedDataPath',
        path.join(fixture, 'derived-data'),
        'CODE_SIGNING_ALLOWED=NO',
        'build',
      ],
      ios
    );
  }
  console.log('Verified installed iOS frameworks and linked simulator and device consumers');
}

const [command, first, second, ...extra] = process.argv.slice(2);
if (command === 'build' && first && second && !extra.length) {
  build(path.resolve(first), path.resolve(second));
} else {
  throw new Error('Usage: node scripts/npm-release-ios-smoke.mjs build <tarballs> <fixture>');
}
