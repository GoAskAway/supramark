import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

type WindowsNativePackage = {
  module: string;
  sourceProject: string;
  moduleHeader: string;
  moduleSource?: string;
  library: string;
  header: string;
  guid: string;
};

const templateProject = 'SupramarkPlantumlNativeWinRT';
const templateDir = 'crates/plantuml-little/packages/react-native/windows/' + templateProject;
const templateFiles = [
  'ReactPackageProvider.cpp',
  'ReactPackageProvider.h',
  'ReactPackageProvider.idl',
  'pch.cpp',
  'pch.h',
  'targetver.h',
  templateProject + '.def',
  templateProject + '.vcxproj',
];

export const windowsNativePackages = new Map<string, WindowsNativePackage>([
  ['crates/supramark-markdown/packages/react-native', {
    module: 'SupramarkMarkdownNative',
    sourceProject: 'SupramarkMarkdownNative',
    moduleHeader: 'SupramarkMarkdownModule.h',
    library: 'supramark_markdown_native',
    header: 'supramark_markdown.h',
    guid: 'DC2A2D6E-3B2A-4C8A-8439-9565986DCA30',
  }],
  ['crates/graphviz-anywhere/packages/react-native', {
    module: 'GraphvizNative',
    sourceProject: 'GraphvizNative',
    moduleHeader: 'GraphvizModule.h',
    moduleSource: 'GraphvizModule.cpp',
    library: 'graphviz_api',
    header: 'graphviz_api.h',
    guid: '2AB570FE-5951-4AC9-804F-A6296D03FF2B',
  }],
  ['crates/d2-little/packages/react-native', {
    module: 'SupramarkD2Native',
    sourceProject: 'SupramarkD2Native',
    moduleHeader: 'SupramarkD2Module.h',
    library: 'supramark_d2_native',
    header: 'supramark_d2.h',
    guid: '4DEC16C9-592E-4FB4-9951-293341BCF742',
  }],
  ['crates/mermaid-little/packages/react-native', {
    module: 'SupramarkMermaidNative',
    sourceProject: 'SupramarkMermaidNative',
    moduleHeader: 'SupramarkMermaidModule.h',
    library: 'supramark_mermaid_native',
    header: 'supramark_mermaid.h',
    guid: 'C0E96B52-AAD2-4E30-940A-52FFA372EA9F',
  }],
  ['crates/plantuml-little/packages/react-native', {
    module: 'SupramarkPlantumlNative',
    sourceProject: templateProject,
    moduleHeader: 'SupramarkPlantumlModule.h',
    library: 'supramark_plantuml_native',
    header: 'supramark_plantuml.h',
    guid: 'BC0170DF-D781-48D2-B050-E53CB6CFCCB0',
  }],
]);

const graphvizExpatNotice = 'LICENSES/expat-MIT.txt';
const require = createRequire(import.meta.url);
const projectName = (info: WindowsNativePackage) => info.module + 'WinRT';
const projectFile = (info: WindowsNativePackage) => projectName(info) + '/' + projectName(info) + '.vcxproj';
const moduleFiles = (info: WindowsNativePackage) =>
  info.moduleSource ? [info.moduleHeader, info.moduleSource] : [info.moduleHeader];

function nativeArtifacts(info: WindowsNativePackage): Array<[string, string, string]> {
  const dll = 'bin/' + info.library + '.dll';
  const lib = 'lib/' + info.library + '.lib';
  const header = 'include/' + info.header;
  return [
    ['x64', header, header],
    ['x64', dll, 'x64/' + dll],
    ['x64', lib, 'x64/' + lib],
    ['arm64', dll, 'arm64/' + dll],
    ['arm64', lib, 'arm64/' + lib],
  ];
}

function windowsDependency(info: WindowsNativePackage) {
  return {
    sourceDir: 'windows',
    projects: [{
      projectFile: projectFile(info),
      directDependency: true,
      cppHeaders: ['winrt/' + info.module + '.h'],
      cppPackageProviders: [info.module + '::ReactPackageProvider'],
    }],
  };
}

function instantiateTemplate(source: string, info: WindowsNativePackage): string {
  return source
    .replaceAll(templateProject, projectName(info))
    .replaceAll('SupramarkPlantumlNative', info.module)
    .replaceAll('SupramarkPlantumlModule.h', info.moduleHeader)
    .replaceAll('supramark_plantuml_native', info.library)
    .replaceAll('supramark_plantuml.h', info.header)
    .replaceAll('BC0170DF-D781-48D2-B050-E53CB6CFCCB0', info.guid)
    .replace('<PlatformToolset>v145</PlatformToolset>',
      '<PlatformToolset Condition="\'$(PlatformToolset)\' == \'\'">v143</PlatformToolset>')
    .replace('<CppWinRTOptimized>true</CppWinRTOptimized>',
      '<CppWinRTOptimized>true</CppWinRTOptimized>\n    <CppWinRTRootNamespaceAutoMerge>true</CppWinRTRootNamespaceAutoMerge>')
    .replace(/Windows .* artifacts are missing\. Run .*?Missing file: \{0\}/,
      'The Windows native artifact is missing from this npm package: {0}');
}

export function windowsNativeFiles(info: WindowsNativePackage): string[] {
  const project = 'windows/' + projectName(info) + '/';
  return [
    'react-native.config.js',
    ...(info.module === 'GraphvizNative' ? [graphvizExpatNotice] : []),
    ...templateFiles.map(file => project + file.replace(templateProject, projectName(info))),
    ...moduleFiles(info).map(file => project + file),
    ...nativeArtifacts(info).map(([, , file]) => 'windows/Frameworks/' + file),
  ];
}

export function stageWindowsNativePackage(
  repo: string,
  artifactRoot: string,
  directory: string,
  stage: string,
  manifest: { files?: string[] }
): void {
  const info = windowsNativePackages.get(directory);
  if (!info) throw new Error('Unknown Windows native package: ' + directory);

  const crate = directory.split('/')[1];
  const artifacts = nativeArtifacts(info).map(([arch, file, relative]) => ({
    source: path.join(artifactRoot, arch, crate, file),
    dest: path.join(stage, 'windows/Frameworks', relative),
  }));
  for (const { source } of artifacts) {
    assert.ok(existsSync(source), 'Missing Windows build artifact: ' + source);
  }
  const project = path.join(stage, 'windows', projectName(info));
  mkdirSync(project, { recursive: true });
  for (const { source, dest } of artifacts) {
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(source, dest);
  }
  if (info.module === 'GraphvizNative') {
    mkdirSync(path.join(stage, 'LICENSES'), { recursive: true });
    copyFileSync(path.join(repo, 'crates', crate, graphvizExpatNotice), path.join(stage, graphvizExpatNotice));
    manifest.files = [...(manifest.files ?? []), graphvizExpatNotice];
  }
  const sourceProject = path.join(repo, directory, 'windows', info.sourceProject);
  for (const file of moduleFiles(info)) {
    copyFileSync(path.join(sourceProject, file), path.join(project, file));
  }
  // The source modules supply the engine bindings. Give each package the same
  // WinRT activation and deployment contract as the existing PlantUML project.
  for (const file of templateFiles) {
    const template = readFileSync(path.join(repo, templateDir, file), 'utf8');
    let text = instantiateTemplate(template, info);
    if (file.endsWith('.vcxproj')) {
      text = text
        .replace(/<!--[\s\S]*?-->/, '<!-- RNW native module wrapping ' + info.library + '.dll. -->')
        .replace('  <PropertyGroup Label="UserMacros" />',
          '  <PropertyGroup Label="UserMacros" />\n' +
          '  <PropertyGroup>\n' +
          '    <!-- C++/WinRT finds the activation export by DLL namespace in unpackaged apps. -->\n' +
          '    <TargetName>' + info.module + '</TargetName>\n' +
          '  </PropertyGroup>');
    }
    if (file.endsWith('.vcxproj') && info.moduleSource) {
      text = text.replace(
        '    <ClCompile Include="ReactPackageProvider.cpp">',
        '    <ClCompile Include="' + info.moduleSource + '">\n' +
        '      <PrecompiledHeader>NotUsing</PrecompiledHeader>\n' +
        '    </ClCompile>\n' +
        '    <ClCompile Include="ReactPackageProvider.cpp">'
      );
    }
    writeFileSync(path.join(project, file.replace(templateProject, projectName(info))), text);
  }

  const configFile = path.join(stage, 'react-native.config.js');
  const config = existsSync(configFile) ? require(configFile) : {};
  config.dependency ??= {};
  config.dependency.platforms ??= {};
  config.dependency.platforms.windows = windowsDependency(info);
  writeFileSync(configFile, 'module.exports = ' + JSON.stringify(config, null, 2) + ';\n');
  manifest.files = [...new Set([...(manifest.files ?? []), 'windows', 'react-native.config.js'])];
}

export function verifyWindowsNativePackage(directory: string, packageRoot: string): void {
  const info = windowsNativePackages.get(directory);
  if (!info) throw new Error('Unknown Windows native package: ' + directory);
  for (const file of windowsNativeFiles(info)) {
    assert.ok(existsSync(path.join(packageRoot, file)), 'Missing installed Windows native asset: ' + file);
  }
  const config = require(path.join(packageRoot, 'react-native.config.js'));
  assert.deepEqual(config.dependency?.platforms?.windows, windowsDependency(info));
}
