const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { getDefaultConfig } = require('@react-native/metro-config');
const { runBuild } = require('metro');

async function check() {
  const config = getDefaultConfig(__dirname);
  config.projectRoot = __dirname;
  config.watchFolders = [__dirname];
  config.maxWorkers = 2;
  config.resolver.useWatchman = false;
  // The CLI has no native UI. Keep the RN engine and Metro's normal resolution
  // for ECharts, zrender and tslib, excluding only unrelated diagram engines.
  config.serializer.getModulesRunBeforeMainModule = () => [];
  config.serializer.getPolyfills = () => [];
  const unused = new Set([
    './mermaid',
    './mathjax',
    '@actrium/graphviz-anywhere-rn',
    'vega',
    'vega-lite',
    '@ungap/structured-clone',
  ]);
  config.resolver.resolveRequest = (context, name, platform) => {
    if (unused.has(name)) return { type: 'empty' };
    // The npm pack step strips .js on relative TS source imports.
    return context.resolveRequest(context, name === '../types.js' ? '../types' : name, platform);
  };
  const { code } = await runBuild(config, {
    entry: 'index.js',
    platform: 'android',
    dev: false,
    minify: false,
  });
  const hermes = 'node_modules/react-native/sdks/hermesc/osx-bin/hermes';
  const svg = execFileSync(hermes, ['-Xmicrotask-queue', '-w', '-'], {
    input: code,
    encoding: 'utf8',
  });
  assert.match(svg, /<svg\b[^>]*viewBox="0 0 600 400"/);
  assert.match(svg, /<path\b/);
  assert.match(svg, />Mon<\/text>/);
}

check().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
