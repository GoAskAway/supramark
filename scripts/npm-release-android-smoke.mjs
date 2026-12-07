import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';

const reactNativeVersion = '0.81.5';
const adapters = ['d2', 'mermaid', 'plantuml'];
const apkPath = 'android/app/build/outputs/apk/release/app-release.apk';
const applicationId = 'com.supramark.releasesmoke';
const passed = 'SUPRAMARK_ANDROID_SMOKE_PASSED';
const failed = 'SUPRAMARK_ANDROID_SMOKE_FAILED';

function build(tarballDirectory, fixture) {
  const tarballs = JSON.parse(readFileSync(path.join(tarballDirectory, 'packages.json'), 'utf8'));
  const packageNames = [
    ...adapters.map(engine => `@goaskaway/supramark-${engine}-native-rn`),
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
    ...dependencies,
  };
  writeFileSync(packageJson, JSON.stringify(app, null, 2));
  // npm needs the DOT adapter as a direct tarball dependency to resolve the
  // engine's unpublished version. PlantUML carries its own Graphviz library.
  writeFileSync(
    path.join(fixture, 'react-native.config.js'),
    `module.exports = { dependencies: { '@goaskaway/graphviz-anywhere-rn': { platforms: { android: null } } } };\n`
  );

  const gradleProperties = path.join(fixture, 'android/gradle.properties');
  writeFileSync(
    gradleProperties,
    readFileSync(gradleProperties, 'utf8').replace(/^reactNativeArchitectures=.*\r?\n/m, '')
  );
  // Select x86 through the app's ABI filter so the adapter projects exercise
  // their defaults with reactNativeArchitectures unset.
  appendFileSync(
    path.join(fixture, 'android/app/build.gradle'),
    `\nandroid {\n    defaultConfig {\n        applicationId "${applicationId}"\n        ndk { abiFilters "x86" }\n    }\n}\n`
  );
  const gradle = path.join(fixture, 'android/build.gradle');
  writeFileSync(gradle, readFileSync(gradle, 'utf8').replace('27.1.12297006', '27.2.12479018'));

  writeFileSync(
    path.join(fixture, 'index.js'),
    `import React, { useEffect, useState } from 'react';
import { AppRegistry, Text } from 'react-native';
import { name } from './app.json';
import { renderViaNative } from '@goaskaway/supramark-engines/rn';
${adapters.map(engine => `import '@goaskaway/supramark-${engine}-native-rn';`).join('\n')}

async function renderDiagrams() {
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
  const [status, setStatus] = useState('Rendering diagrams');
  useEffect(() => {
    renderDiagrams()
      .then(() => setStatus('${passed}'))
      .catch(error => setStatus('${failed}: ' + error.message));
  }, []);
  return React.createElement(Text, { accessible: true, style: { padding: 32 } }, status);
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
  for (const engine of adapters) {
    for (const library of [`libsupramark_${engine}_jni.so`, `libsupramark_${engine}_native.so`]) {
      assert.ok(files.has(`lib/x86/${library}`), `x86 APK is missing ${library}`);
    }
  }
  assert.ok(
    files.has('lib/x86/libsupramark_plantuml_graphviz.so'),
    'x86 APK is missing PlantUML Graphviz'
  );
  assert.ok(
    ![...files].some(file => /^lib\/[^/]+\/[^/]+/.test(file) && !file.startsWith('lib/x86/')),
    'APK contains other ABIs'
  );
  console.log('Verified all three x86 diagram bridges in the release APK');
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
  while (Date.now() < deadline) {
    let screen;
    try {
      adb('shell', 'uiautomator', 'dump', dump);
      screen = adb('exec-out', 'cat', dump);
    } catch {
      await setTimeout(1000);
      continue;
    }
    const error = screen.match(new RegExp(`text="(${failed}[^"]*)"`));
    if (error) throw new Error(error[1]);
    if (screen.includes(passed)) {
      console.log(
        'Android rendered all three diagrams and preserved the PlantUML relationship label'
      );
      return;
    }
    await setTimeout(1000);
  }
  console.error(adb('logcat', '-d', '-t', '200', 'AndroidRuntime:E', 'ReactNativeJS:V', '*:S'));
  throw new Error('The Android release smoke test did not finish');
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
