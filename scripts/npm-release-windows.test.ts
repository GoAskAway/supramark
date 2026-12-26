import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  stageWindowsNativePackage,
  verifyWindowsNativePackage,
  windowsNativePackages,
} from './npm-release-windows';

const repo = path.resolve(import.meta.dir, '..');
const require = createRequire(import.meta.url);

for (const [directory, info] of windowsNativePackages) {
  test(info.module + ': ships RNW autolinking and both Windows runtimes', () => {
    const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'supramark-win-publish-'));
    try {
      const stage = path.join(root, 'package');
      mkdirSync(stage);
      const manifest = { files: ['src', 'windows'] };
      assert.throws(
        () => stageWindowsNativePackage(repo, root, directory, stage, manifest),
        /Missing Windows build artifact/
      );

      const crate = directory.split('/')[1];
      const x64Header = path.join(root, 'x64', crate, 'include', info.header);
      mkdirSync(path.dirname(x64Header), { recursive: true });
      writeFileSync(x64Header, 'shared header');
      for (const arch of ['x64', 'arm64']) {
        for (const file of ['bin/' + info.library + '.dll', 'lib/' + info.library + '.lib']) {
          const dest = path.join(root, arch, crate, file);
          mkdirSync(path.dirname(dest), { recursive: true });
          writeFileSync(dest, arch);
        }
      }
      const armImportLibrary = path.join(root, 'arm64', crate, 'lib', info.library + '.lib');
      unlinkSync(armImportLibrary);
      assert.throws(
        () => stageWindowsNativePackage(repo, root, directory, stage, manifest),
        /Missing Windows build artifact.*arm64/
      );
      writeFileSync(armImportLibrary, 'arm64');
      stageWindowsNativePackage(repo, root, directory, stage, manifest);
      verifyWindowsNativePackage(directory, stage);
      const config = require(path.join(stage, 'react-native.config.js'));
      const windows = config.dependency.platforms.windows;
      const [project] = windows.projects;
      assert.equal(project.directDependency, true);
      assert.deepEqual(project.cppPackageProviders, [info.module + '::ReactPackageProvider']);
      const xml = readFileSync(path.join(stage, windows.sourceDir, project.projectFile), 'utf8');
      assert.match(xml, /<PlatformToolset[^>]*>v143<\/PlatformToolset>/);
      assert.match(xml, /<DeploymentContent>true<\/DeploymentContent>/);
      assert.ok(xml.includes(`<TargetName>${info.module}</TargetName>`));
      assert.ok(xml.includes(info.library + '.dll'));
      assert.ok(xml.includes(info.library + '.lib'));
      assert.ok(xml.includes(info.header));
      assert.ok(manifest.files.includes('windows'));
      for (const arch of ['x64', 'arm64']) {
        for (const file of ['bin/' + info.library + '.dll', 'lib/' + info.library + '.lib']) {
          assert.equal(readFileSync(path.join(stage, 'windows/Frameworks', arch, file), 'utf8'), arch);
        }
      }
      unlinkSync(path.join(stage, 'windows/Frameworks/arm64/bin', info.library + '.dll'));
      assert.throws(
        () => verifyWindowsNativePackage(directory, stage),
        /Missing installed Windows native asset/
      );
    } finally {
      assert.equal(path.dirname(root), realpathSync(tmpdir()));
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test('PlantUML Windows import library covers the public C API', () => {
  const root = path.join(repo, 'crates/plantuml-little');
  const header = readFileSync(path.join(root, 'packages/native/include/supramark_plantuml.h'), 'utf8');
  const build = readFileSync(path.join(root, 'scripts/build-windows.sh'), 'utf8');
  const symbols = build.match(/^EXPORTS\r?\n([\s\S]*?)^DEF_EOF/m)?.[1].trim().split(/\s+/);
  const functions = [...header.matchAll(/^[\w *]+\b(supramark_\w+)\s*\(/gm)].map(match => match[1]);
  assert.ok(functions.length > 0);
  assert.deepEqual(new Set(symbols), new Set(functions));
});
