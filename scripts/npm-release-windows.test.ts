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
  test(info.module + ': ships RNW autolinking and the x64 native runtime', () => {
    const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'supramark-win-publish-'));
    try {
      const stage = path.join(root, 'package');
      mkdirSync(stage);
      const manifest = { files: ['src', 'windows'] };
      assert.throws(
        () => stageWindowsNativePackage(repo, root, directory, stage, manifest),
        /Missing Windows build artifact/
      );

      const native = path.join(root, directory.split('/')[1]);
      for (const file of [
        'bin/' + info.library + '.dll',
        'lib/' + info.library + '.lib',
        'include/' + info.header,
      ]) {
        const dest = path.join(native, file);
        mkdirSync(path.dirname(dest), { recursive: true });
        writeFileSync(dest, file);
      }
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
      unlinkSync(path.join(stage, 'windows/Frameworks/x64/bin', info.library + '.dll'));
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
