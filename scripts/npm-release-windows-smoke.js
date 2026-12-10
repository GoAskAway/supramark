import React, { useEffect } from 'react';
import { AppRegistry, Text } from 'react-native';
import { parse } from '@goaskaway/supramark-core/rn';
import { createReactNativeDiagramEngine, renderViaNative } from '@goaskaway/supramark-engines/rn';
import '@goaskaway/supramark-markdown-native-rn';
import '@goaskaway/supramark-d2-native-rn';
import '@goaskaway/supramark-mermaid-native-rn';
import '@goaskaway/supramark-plantuml-native-rn';
import { name } from './app.json';

function reportResult(message) {
  global.nativeLoggingHook(message, 1);
}

async function checkNativeModules() {
  const ast = await parse('# Windows npm smoke');
  if (ast.children[0]?.type !== 'heading') throw new Error('Markdown did not return a heading');

  for (const [name, source] of [
    ['d2', 'a -> b'],
    ['mermaid', 'flowchart TD\nA-->B'],
    ['plantuml', '@startuml\nAlice -> Bob: hello\n@enduml'],
  ]) {
    const svg = await renderViaNative(name, source);
    if (!svg?.includes('<svg')) throw new Error(name + ' did not return native SVG');
  }

  const classDiagram = await renderViaNative(
    'plantuml',
    '@startuml\nleft to right direction\nclass Client\nclass Service\n' +
      'Client --> Service : SmokeRelationshipExpectedBetweenClasses\n@enduml'
  );
  if (!classDiagram?.includes('<svg')) throw new Error('PlantUML class diagram did not return SVG');
  const labels = Object.fromEntries(Array.from(
    classDiagram.matchAll(/<text\b([^>]*)>(Client|Service|SmokeRelationshipExpectedBetweenClasses)<\/text>/g),
    ([, attributes, label]) => {
      const left = Number(attributes.match(/\bx="([^"]+)"/)?.[1]);
      const width = Number(attributes.match(/\btextLength="([^"]+)"/)?.[1]);
      return [label, { left, right: left + width }];
    }
  ));
  const relation = labels.SmokeRelationshipExpectedBetweenClasses;
  if (!(labels.Client?.right < relation?.left && relation?.right < labels.Service?.left)) {
    throw new Error('PlantUML relationship text overlaps a class label');
  }

  const result = await createReactNativeDiagramEngine().render({
    engine: 'dot',
    code: 'digraph { a [shape=plain label=<<TABLE BORDER="0" CELLBORDER="1">' +
      '<TR><TD BGCOLOR="tomato">SmokeTable</TD></TR></TABLE>>] }',
  });
  if (!result.success || result.format !== 'svg' || !result.payload.includes('<svg'))
    throw new Error('Graphviz did not return SVG: ' + result.payload);
  if (!result.payload.includes('>SmokeTable</text>') || !/fill="(?:tomato|#ff6347)"/i.test(result.payload)) {
    throw new Error('Graphviz did not render the HTML table cell and its background');
  }
}

function Smoke() {
  useEffect(() => {
    checkNativeModules().then(
      () => reportResult('SUPRAMARK_WINDOWS_SMOKE_PASSED'),
      error => reportResult('SUPRAMARK_WINDOWS_SMOKE_FAILED ' + String(error))
    );
  }, []);
  return React.createElement(Text, null, 'Supramark Windows npm smoke');
}

AppRegistry.registerComponent(name, () => Smoke);
