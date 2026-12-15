import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';

const reactNativeVersion = '0.81.5';
const adapters = ['d2', 'mermaid', 'plantuml'];
const abis = ['arm64-v8a', 'x86'];
const apkPath = 'android/app/build/outputs/apk/release/app-release.apk';
const applicationId = 'com.supramark.releasesmoke';
const passed = 'SUPRAMARK_ANDROID_SMOKE_PASSED';
const failed = 'SUPRAMARK_ANDROID_SMOKE_FAILED';

function build(tarballDirectory, fixture) {
  const tarballs = JSON.parse(readFileSync(path.join(tarballDirectory, 'packages.json'), 'utf8'));
  const packageNames = [
    ...adapters.map(engine => `@goaskaway/supramark-${engine}-native-rn`),
    '@goaskaway/supramark-markdown-native-rn',
    '@goaskaway/supramark-markdown-web',
    '@goaskaway/supramark-core',
    '@goaskaway/supramark-rn',
    '@goaskaway/supramark-rn-selection',
    '@goaskaway/supramark-feature-video',
    '@goaskaway/supramark-feature-weather',
    '@goaskaway/supramark-feature-card-vison',
    '@goaskaway/vison-rn',
    '@goaskaway/supramark-engines',
    '@goaskaway/graphviz-anywhere-rn',
    '@goaskaway/graphviz-anywhere-web',
    '@goaskaway/d2-little-web',
    '@goaskaway/mermaid-little-web',
    '@goaskaway/plantuml-little-web',
  ];
  const dependencies = Object.fromEntries(
    packageNames.map(name => {
      const tarball = tarballs.find(entry => entry.name === name);
      assert.ok(tarball, `Missing ${name} from the release manifest`);
      return [name, `file:${path.join(tarballDirectory, tarball.filename)}`];
    })
  );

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
  execFileSync('tar', ['-xzf', archive, '-C', fixture, '--strip-components=2', 'package/template']);
  rmSync(archive);

  const packageJson = path.join(fixture, 'package.json');
  const app = JSON.parse(readFileSync(packageJson, 'utf8'));
  app.dependencies = {
    react: app.dependencies.react,
    'react-native': reactNativeVersion,
    'react-native-svg': '15.15.3',
    ...dependencies,
  };
  writeFileSync(packageJson, JSON.stringify(app, null, 2));
  const gradleProperties = path.join(fixture, 'android/gradle.properties');
  writeFileSync(
    gradleProperties,
    readFileSync(gradleProperties, 'utf8').replace(/^reactNativeArchitectures=.*\r?\n/m, '')
  );
  // Build for ARM64 and for the x86 test emulator, with the adapter projects
  // using their default ABI filters.
  appendFileSync(
    path.join(fixture, 'android/app/build.gradle'),
    `\nandroid {\n    defaultConfig {\n        applicationId "${applicationId}"\n        ndk { abiFilters ${abis.map(abi => `"${abi}"`).join(', ')} }\n    }\n}\n`
  );
  const gradle = path.join(fixture, 'android/build.gradle');
  writeFileSync(gradle, readFileSync(gradle, 'utf8').replace('27.1.12297006', '27.2.12479018'));

  writeFileSync(
    path.join(fixture, 'index.js'),
    `import React, { useEffect, useState } from 'react';
import { AppRegistry, Text, View } from 'react-native';
// Metro can defer named imports until the parent effect, after Supramark parses.
import '@goaskaway/supramark-markdown-native-rn';
import { parse } from '@goaskaway/supramark-core/rn';
import { Supramark } from '@goaskaway/supramark-rn';
import { name } from './app.json';
import { renderDot } from '@goaskaway/graphviz-anywhere-rn';
import { renderViaNative } from '@goaskaway/supramark-engines/rn';
${adapters.map(engine => `import '@goaskaway/supramark-${engine}-native-rn';`).join('\n')}

async function verifyNativePackages() {
  const ast = await parse('# Android smoke test');
  if (ast.children[0]?.type !== 'heading') {
    throw new Error('Unexpected native Markdown output');
  }
  const dot = await renderDot('digraph { a -> b }');
  if (!dot.includes('<svg')) {
    throw new Error('Graphviz did not render an SVG');
  }

  for (const [engine, source] of [
    ['d2', 'a -> b'],
    ['mermaid', 'flowchart TD\\nA-->B'],
    ['plantuml', '@startuml\\nclass A\\nclass B\\nA --> B : owns\\n@enduml'],
  ]) {
    const svg = await renderViaNative(engine, source);
    if (!svg?.includes('<svg')) throw new Error(engine + ' did not render an SVG');
    if (engine === 'plantuml' && !svg.includes('>owns<')) {
      throw new Error('PlantUML dropped the class relationship label');
    }
  }
}

function App() {
  const [status, setStatus] = useState('Verifying native packages');
  useEffect(() => {
    verifyNativePackages()
      .then(() => setStatus('${passed}'))
      .catch(error => setStatus('${failed}: ' + error.message));
  }, []);
  const markdown = [
    ':::vison', '{"type":"text","props":{"text":"VisonReady"}}', ':::', '',
    ':::weather yaml', 'location: WeatherReady', ':::', '',
    ':::video', '{"src":"https://example.org/movie.mp4","title":"VideoReady"}', ':::',
  ].join('\\n');
  return React.createElement(View, { style: { paddingTop: 32 } },
    React.createElement(Text, { accessible: true }, status),
    React.createElement(Supramark, {
      markdown,
      errorFallback: error => React.createElement(Text, { accessible: true },
        '${failed}: ' + error.type + ': ' + error.message)
    })
  );
}

AppRegistry.registerComponent(name, () => App);
`
  );

  execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], {
    cwd: fixture,
    stdio: 'inherit',
  });
  execFileSync('bash', ['gradlew', '--no-daemon', '--max-workers=4', ':app:assembleRelease'], {
    cwd: path.join(fixture, 'android'),
    stdio: 'inherit',
  });
  const files = new Set(
    execFileSync('unzip', ['-Z1', path.join(fixture, apkPath)], { encoding: 'utf8' }).split('\n')
  );
  const libraries = [
    ...[...adapters, 'markdown'].flatMap(engine => [
      `libsupramark_${engine}_jni.so`,
      `libsupramark_${engine}_native.so`,
    ]),
    'libgraphviz_jni.so',
    'libgraphviz_api.so',
    'libsupramark_plantuml_graphviz.so',
  ];
  for (const abi of abis) {
    for (const library of libraries) {
      assert.ok(files.has(`lib/${abi}/${library}`), `APK is missing ${library} for ${abi}`);
    }
  }
  const packagedAbis = new Set(
    [...files].flatMap(file => /^lib\/([^/]+)\/[^/]+$/.exec(file)?.[1] ?? [])
  );
  assert.deepEqual(packagedAbis, new Set(abis), 'Unexpected ABIs in the APK');
  console.log(`Verified native libraries for ${abis.join(', ')} in the release APK`);
}

function adb(...args) {
  return execFileSync('adb', args, { encoding: 'utf8', timeout: 20000 });
}

async function smoke(fixture) {
  const dump = '/data/local/tmp/supramark-release-smoke.xml';
  adb('install', '-r', path.join(fixture, apkPath));
  adb('shell', 'rm', '-f', dump);
  adb('shell', 'am', 'force-stop', applicationId);
  const start = adb(
    'shell',
    'am',
    'start',
    '-W',
    '-n',
    `${applicationId}/com.helloworld.MainActivity`
  );
  assert.match(start, /Status: ok/);

  const deadline = Date.now() + 120000;
  const expected = [passed, 'VisonReady', 'WeatherReady', 'Play video: VideoReady'];
  let missing = expected;
  let lastDumpError;
  while (Date.now() < deadline) {
    let screen;
    try {
      adb('shell', 'uiautomator', 'dump', dump);
      screen = adb('exec-out', 'cat', dump);
      lastDumpError = undefined;
    } catch (cause) {
      lastDumpError = cause;
      await setTimeout(1000);
      continue;
    }
    const error = screen.match(new RegExp(`text="(${failed}[^"]*)"`));
    if (error) throw new Error(error[1]);
    missing = expected.filter(label => !screen.includes(label));
    if (missing.length === 0) {
      console.log(
        'Android verified native diagram SVG and displayed Vison, weather and video cards'
      );
      return;
    }
    await setTimeout(1000);
  }
  console.error(adb('logcat', '-d', '-t', '200', 'AndroidRuntime:E', 'ReactNativeJS:V', '*:S'));
  throw new Error('Android smoke test timed out. Missing labels: ' + missing.join(', '), {
    cause: lastDumpError,
  });
}

const [command, first, second] = process.argv.slice(2);
if (command === 'build' && first && second) {
  build(path.resolve(first), path.resolve(second));
} else if (command === 'smoke' && first && !second) {
  await smoke(path.resolve(first));
} else {
  throw new Error(
    'Usage: node scripts/npm-release-android-smoke.mjs build <tarballs> <fixture> | smoke <fixture>'
  );
}
