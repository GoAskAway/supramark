#!/usr/bin/env bun
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import {
  diagramNativeFiles,
  diagramNativeLicense,
  diagramNativePackages,
  graphviz,
  stageDiagramNativePackage,
  verifyDiagramNativePackage,
} from './npm-release-native';
import { stageWindowsNativePackage, windowsNativeFiles, windowsNativePackages } from './npm-release-windows';

// No native compiler, CocoaPods, registry access, or binary build is needed here.
// Full installed universal-binary / CocoaPods / Metro checks live in `verify`.
const repo = path.resolve(import.meta.dir, '..');
const fixture = realpathSync(mkdtempSync(path.join(tmpdir(), 'supramark-npm-selftest-')));
let failures = 0;
let passed = 0;
function test(name: string, body: () => void): void {
  try {
    body();
    passed += 1;
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n${String(error)}`);
  }
}

try {
  test('release plan maps all 18 package names and candidate versions', () => {
    const output = execFileSync('bun', [path.join(repo, 'scripts/npm-release.ts'), 'plan'], {
      encoding: 'utf8',
      env: { ...process.env, SUPRAMARK_NPM_RC: '99' },
    });
    const lines = output.trim().split('\n');
    assert.equal(lines.length, 18);
    for (const name of ['vison-rn', 'supramark-feature-card-vison', 'supramark-feature-video', 'supramark-feature-weather']) {
      assert.ok(lines.some(line => line.startsWith(`@goaskaway/${name}@`)), name);
    }
    for (const line of lines)
      assert.match(line, /^@goaskaway\/[^@]+@[^@]+-rc\.99$|^@goaskaway\/[^@]+@[^@]+\.rc\.99$/);
    assert.throws(() =>
      execFileSync('bun', [path.join(repo, 'scripts/npm-release.ts'), 'plan'], {
        env: { ...process.env, SUPRAMARK_NPM_RC: '0' },
        stdio: 'pipe',
      })
    );
  });

  test('synchronous Metro wrapper rejects the old top-level await', () => {
    assert.throws(
      () => new Function('const result = await engine.render({ engine: "d2", code: "a -> b" });'),
      SyntaxError
    );
  });

  test('npm stages only iOS XCFramework slices without changing source or macOS dylibs', () => {
    const source = path.join(fixture, 'apple-source', 'Example.xcframework');
    const stage = path.join(fixture, 'apple-package');
    const destination = path.join(stage, 'ios/Frameworks/Example.xcframework');
    const dylib = path.join(stage, 'macos/Frameworks/lib/libexample.dylib');
    const slices = [
      {
        LibraryIdentifier: 'ios-arm64',
        SupportedPlatform: 'ios',
        SupportedArchitectures: ['arm64'],
      },
      {
        LibraryIdentifier: 'macos-arm64_x86_64',
        SupportedPlatform: 'macos',
        SupportedArchitectures: ['arm64', 'x86_64'],
      },
      {
        LibraryIdentifier: 'ios-arm64_x86_64-simulator',
        SupportedPlatform: 'ios',
        SupportedPlatformVariant: 'simulator',
        SupportedArchitectures: ['arm64', 'x86_64'],
      },
    ].map(slice => ({ ...slice, LibraryPath: 'libexample.a', HeadersPath: 'Headers' }));
    for (const { LibraryIdentifier } of slices) {
      const directory = path.join(source, LibraryIdentifier);
      mkdirSync(path.join(directory, 'Headers'), { recursive: true });
      writeFileSync(path.join(directory, 'libexample.a'), `binary for ${LibraryIdentifier}`);
      writeFileSync(path.join(directory, 'Headers/example.h'), '// header\n');
    }
    const sourcePlist = path.join(source, 'Info.plist');
    const writePlist = (filename: string, value: unknown): void => {
      execFileSync(
        'python3',
        [
          '-c',
          'import json,plistlib,sys; plistlib.dump(json.load(sys.stdin), open(sys.argv[1], "wb"), sort_keys=False)',
          filename,
        ],
        { input: JSON.stringify(value) }
      );
    };
    const readPlist = (filename: string): Record<string, unknown> =>
      JSON.parse(
        execFileSync(
          'python3',
          [
            '-c',
            'import json,plistlib,sys; print(json.dumps(plistlib.load(open(sys.argv[1], "rb"))))',
            filename,
          ],
          { encoding: 'utf8' }
        )
      );
    const metadata = {
      CFBundlePackageType: 'XFWK',
      XCFrameworkFormatVersion: '1.0',
      AvailableLibraries: slices,
    };
    writePlist(sourcePlist, metadata);
    const originalPlist = readFileSync(sourcePlist);
    mkdirSync(path.dirname(dylib), { recursive: true });
    writeFileSync(dylib, 'macOS dynamic library');
    const helper = path.join(repo, 'scripts/npm-release-ios-framework.py');
    execFileSync('python3', [helper, source, destination]);

    const staged = readPlist(path.join(destination, 'Info.plist'));
    assert.deepEqual(staged, { ...metadata, AvailableLibraries: [slices[0], slices[2]] });
    assert.deepEqual(
      readdirSync(destination).sort(),
      ['Info.plist', 'ios-arm64', 'ios-arm64_x86_64-simulator'].sort()
    );
    for (const { LibraryIdentifier } of [slices[0], slices[2]]) {
      assert.deepEqual(
        readFileSync(path.join(destination, LibraryIdentifier, 'libexample.a')),
        readFileSync(path.join(source, LibraryIdentifier, 'libexample.a'))
      );
    }
    assert.deepEqual(readFileSync(sourcePlist), originalPlist);
    assert.ok(existsSync(path.join(source, 'macos-arm64_x86_64/libexample.a')));

    writeFileSync(
      path.join(stage, 'package.json'),
      JSON.stringify({ name: 'ios-framework-fixture', version: '0.0.0', files: ['ios', 'macos'] })
    );
    const [packed] = JSON.parse(
      execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', fixture], {
        cwd: stage,
        encoding: 'utf8',
      })
    ) as Array<{ filename: string; files: Array<{ path: string }> }>;
    const files = new Set(packed.files.map(file => file.path));
    assert.ok(files.has('macos/Frameworks/lib/libexample.dylib'));
    assert.ok(files.has('ios/Frameworks/Example.xcframework/ios-arm64/libexample.a'));
    assert.ok(
      files.has('ios/Frameworks/Example.xcframework/ios-arm64_x86_64-simulator/libexample.a')
    );
    assert.ok(![...files].some(file => file.includes('Example.xcframework/macos-')));
    const archivedPlist = execFileSync('tar', [
      '-xOf',
      path.join(fixture, packed.filename),
      'package/ios/Frameworks/Example.xcframework/Info.plist',
    ]);
    assert.deepEqual(
      JSON.parse(
        execFileSync(
          'python3',
          [
            '-c',
            'import json,plistlib,sys; print(json.dumps(plistlib.loads(sys.stdin.buffer.read())))',
          ],
          { input: archivedPlist, encoding: 'utf8' }
        )
      ),
      staged
    );

    const restaged = path.join(fixture, 'apple-restaged.xcframework');
    execFileSync('python3', [helper, destination, restaged]);
    assert.deepEqual(readPlist(path.join(restaged, 'Info.plist')), staged);

    const invalidSource = path.join(fixture, 'apple-invalid.xcframework');
    cpSync(source, invalidSource, { recursive: true });
    writePlist(path.join(invalidSource, 'Info.plist'), {
      ...metadata,
      AvailableLibraries: [slices[0], { ...slices[2], SupportedArchitectures: ['arm64'] }],
    });
    assert.throws(() =>
      execFileSync(
        'python3',
        [helper, invalidSource, path.join(fixture, 'invalid-output.xcframework')],
        { stdio: 'pipe' }
      )
    );
  });

  for (const [directory, info] of diagramNativePackages) {
    const stage = path.join(fixture, info.engine);
    mkdirSync(path.join(stage, 'LICENSES'), { recursive: true });
    mkdirSync(path.join(stage, 'src'));
    mkdirSync(path.join(stage, 'ios'));
    const binary = Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0x00, 0xff, 0x80, 0x01]);
    cpSync(
      path.join(repo, directory, `${info.module}.podspec`),
      path.join(stage, `${info.module}.podspec`)
    );
    for (const file of diagramNativeFiles(info).filter(file => /^(?:android|ios)\//.test(file))) {
      const destination = path.join(stage, file);
      mkdirSync(path.dirname(destination), { recursive: true });
      if (file.endsWith('.so') || file.endsWith('.a') || file.endsWith('Info.plist')) {
        writeFileSync(destination, binary);
      } else if (file.includes('/Frameworks/')) {
        writeFileSync(destination, '// native FFI header fixture\n');
      } else {
        cpSync(path.join(repo, directory, file), destination);
      }
    }
    const sourceManifest = JSON.parse(
      readFileSync(path.join(repo, directory, 'package.json'), 'utf8')
    );
    const sourceReadme = readFileSync(path.join(repo, directory, 'README.md'));
    const manifest = {
      name: `@goaskaway/supramark-${info.engine}-native-rn`,
      version: '0.1.0-rc.99',
      description: `macOS ${info.label} native adapter`,
      repository: sourceManifest.repository,
      author: sourceManifest.author,
      license: diagramNativeLicense(info),
      files: [...sourceManifest.files, 'LICENSES'] as string[],
    };
    const dylib = `macos/Frameworks/lib/libsupramark_${info.engine}_native.dylib`;
    const header = `macos/Frameworks/include/supramark_${info.engine}.h`;
    for (const file of [dylib, header])
      mkdirSync(path.dirname(path.join(stage, file)), { recursive: true });
    writeFileSync(path.join(stage, dylib), binary);
    writeFileSync(path.join(stage, header), '// native FFI header fixture\n');
    writeFileSync(path.join(stage, 'src/index.ts'), 'export {};\n');
    const windows = windowsNativePackages.get(directory)!;
    const windowsArtifacts = path.join(fixture, 'windows-native');
    const crate = directory.split('/')[1];
    for (const [arch, relative] of [
      ['x64', 'include/' + windows.header],
      ['x64', 'bin/' + windows.library + '.dll'],
      ['x64', 'lib/' + windows.library + '.lib'],
      ['arm64', 'bin/' + windows.library + '.dll'],
      ['arm64', 'lib/' + windows.library + '.lib'],
    ]) {
      const file = path.join(windowsArtifacts, arch, crate, relative);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, binary);
    }
    stageWindowsNativePackage(repo, windowsArtifacts, directory, stage, manifest);
    stageDiagramNativePackage(repo, directory, stage, manifest);
    writeFileSync(path.join(stage, 'package.json'), JSON.stringify(manifest));

    test(`${info.engine}: package supports iOS, Android and macOS discovery`, () => {
      verifyDiagramNativePackage(directory, stage);
      assert.ok(!manifest.files.some(entry => /^!?scripts(?:\/|$)/.test(entry)));
      assert.ok(manifest.files.includes('android'));
      assert.ok(manifest.files.includes('react-native.config.js'));
      const podspec = readFileSync(path.join(stage, `${info.module}.podspec`), 'utf8');
      assert.match(
        podspec,
        new RegExp(`macos/Frameworks/lib/libsupramark_${info.engine}_native\\.dylib`)
      );
      assert.match(podspec, /s\.source_files = "ios\/\*\.\{h,m,mm\}"/);
      if (info.engine === 'plantuml') assert.match(podspec, /s\.libraries = "c\+\+", "expat", "z"/);
      assert.deepEqual(readFileSync(path.join(repo, directory, 'README.md')), sourceReadme);
    });

    test(`${info.engine}: preserve real component licenses and copyright notices`, () => {
      const upstream = readFileSync(path.resolve(repo, directory, '../../LICENSE'), 'utf8');
      const notice = readFileSync(
        path.join(stage, 'LICENSES', `${info.engine}-little.txt`),
        'utf8'
      );
      const rootLicense = readFileSync(path.join(stage, 'LICENSE'), 'utf8');
      assert.equal(notice, upstream);
      assert.ok(rootLicense.includes(upstream));
      assert.doesNotMatch(rootLicense, /<year>|<copyright holders>/);
      if (info.engine === 'mermaid') {
        assert.equal(readFileSync(path.join(stage, 'LICENSES/MIT.txt'), 'utf8'), upstream);
      }
      if (info.engine === 'plantuml') {
        assert.equal(manifest.license, 'MPL-2.0 AND Apache-2.0 AND EPL-2.0 AND MIT');
        assert.match(rootLicense, /React Native wrapper code: MPL-2\.0/);
        assert.match(rootLicense, /native library: Apache-2\.0/);
        assert.match(rootLicense, /Bundled Graphviz library: EPL-2\.0/);
        assert.match(rootLicense, /Bundled Android and Windows Expat library: MIT/);
        assert.deepEqual(
          readFileSync(path.join(stage, 'LICENSES/expat-MIT.txt')),
          readFileSync(path.join(repo, 'crates/graphviz-anywhere/LICENSES/expat-MIT.txt'))
        );
        assert.equal(sourceManifest.license, 'MPL-2.0');
      }
    });

    if (info.engine === 'plantuml') {
      test('plantuml: Graphviz notices pin the linked revision and source availability', () => {
        // The redistributed license must be the pinned text, byte for byte.
        const shipped = readFileSync(path.join(stage, 'LICENSES/graphviz-EPL-2.0.txt'));
        assert.deepEqual(shipped, readFileSync(path.join(repo, 'LICENSES/EPL-2.0.txt')));
        // Verbatim copy of the pinned upstream LICENSE/COPYING text.
        assert.equal(
          createHash('sha256').update(shipped).digest('hex'),
          '0becf16567beb77fa252b7664631dd177c8f9a1889e48995b45379c7130e5303'
        );
        assert.match(shipped.toString(), /^Eclipse Public License - v 2\.0/);
        const notice = readFileSync(path.join(stage, 'LICENSES/graphviz-NOTICE.txt'), 'utf8');
        for (const required of [
          graphviz.version,
          graphviz.revision,
          `${graphviz.source}.git`,
          graphviz.patch,
          'EPL-2.0 section 3.1',
          `libsupramark_${info.engine}_native.dylib`,
          'libsupramark_plantuml_graphviz.so',
        ]) {
          assert.ok(notice.includes(required), `notice is missing ${required}`);
        }
        assert.doesNotMatch(notice, /<revision>|<patch>|\bTBD\b/);
      });

      test('plantuml: Graphviz notice constants match the build inputs', () => {
        assert.ok(existsSync(path.join(repo, graphviz.patch)));
        const common = readFileSync(
          path.join(repo, 'crates/graphviz-anywhere/scripts/common.sh'),
          'utf8'
        );
        assert.ok(
          common.includes(`GRAPHVIZ_VERSION="${graphviz.version}"`),
          `Graphviz version drifted from ${graphviz.version}`
        );
        assert.ok(
          common.includes(path.basename(graphviz.patch)),
          `build no longer applies ${graphviz.patch}`
        );
        const submodule = execFileSync(
          'git',
          ['-C', repo, 'submodule', 'status', '--', 'crates/graphviz-anywhere/graphviz'],
          { encoding: 'utf8' }
        );
        assert.ok(submodule.includes(graphviz.revision), `submodule pin drifted: ${submodule}`);
      });
    }

    test(`${info.engine}: README imports stay at module scope and render parses in a Metro wrapper`, () => {
      const readme = readFileSync(path.join(stage, 'README.md'), 'utf8');
      assert.match(readme, /Android prebuilt libraries are included/);
      assert.match(readme, /#build-prerequisites-monorepo-dev/);
      assert.doesNotMatch(readme, /npm run prepare-native/);
      const example = readme.match(/```ts\n([\s\S]*?)\n```/)?.[1];
      assert.ok(example);
      const parsed = ts.createSourceFile('index.macos.ts', example, ts.ScriptTarget.Latest, true);
      assert.equal(parsed.statements.filter(ts.isImportDeclaration).length, 2);
      assert.ok(parsed.statements.some(ts.isFunctionDeclaration));
      assert.match(example, /void renderDiagram\(\)\.catch\(console\.error\)/);
      assert.match(example, new RegExp(`engine: '${info.engine}'`));
      const compiled = ts.transpileModule(example, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      });
      assert.doesNotThrow(() => new Function('require', 'module', 'exports', compiled.outputText));
    });

    test(`${info.engine}: installed validation rejects every missing required asset`, () => {
      for (const file of diagramNativeFiles(info)) {
        const filename = path.resolve(stage, file);
        assert.ok(filename.startsWith(stage + path.sep));
        const bytes = readFileSync(filename);
        unlinkSync(filename);
        try {
          assert.throws(
            () => verifyDiagramNativePackage(directory, stage),
            /Missing installed native asset/
          );
        } finally {
          writeFileSync(filename, bytes);
        }
      }
      verifyDiagramNativePackage(directory, stage);
      assert.deepEqual(readFileSync(path.join(stage, dylib)), binary);
    });

    test(`${info.engine}: legacy-scope scan covers text without touching native binaries`, () => {
      const filename = path.join(stage, 'src/index.ts');
      writeFileSync(filename, "import '@supramark/engines/rn';\n");
      try {
        assert.throws(() => verifyDiagramNativePackage(directory, stage), /Legacy package scope/);
      } finally {
        writeFileSync(filename, 'export {};\n');
      }
      verifyDiagramNativePackage(directory, stage);
      assert.deepEqual(readFileSync(path.join(stage, dylib)), binary);
    });

    test(`${info.engine}: npm pack includes config, shared bridge, notices and exact native paths`, () => {
      const [packed] = JSON.parse(
        execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', fixture], {
          cwd: stage,
          encoding: 'utf8',
        })
      ) as Array<{ files: Array<{ path: string }> }>;
      const files = new Set(packed.files.map(file => file.path));
      for (const file of diagramNativeFiles(info))
        assert.ok(files.has(file), `Tarball is missing ${file}`);
      for (const file of windowsNativeFiles(windows))
        assert.ok(files.has(file), `Tarball is missing ${file}`);
      for (const file of files) assert.doesNotMatch(file, /^scripts\//);
    });
  }
} finally {
  assert.equal(path.dirname(fixture), realpathSync(tmpdir()));
  assert.ok(path.basename(fixture).startsWith('supramark-npm-selftest-'));
  rmSync(fixture, { recursive: true, force: true });
}
console.log(`\n${passed} passed, ${failures} failed`);
process.exitCode = failures ? 1 : 0;
