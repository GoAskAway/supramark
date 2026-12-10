param(
    [Parameter(Mandatory)] [string] $Tarballs,
    [Parameter(Mandatory)] [string] $Consumer
)

$ErrorActionPreference = 'Stop'
$Tarballs = (Resolve-Path -LiteralPath $Tarballs).Path
$null = New-Item -Path $Consumer -ItemType Directory
$project = 'SupramarkNpmSmoke'

function Invoke-Checked([string] $Command, [string[]] $Arguments) {
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command failed with exit code $LASTEXITCODE." }
}

Push-Location -LiteralPath $Consumer
try {
    @{ name = 'supramark-npm-windows-smoke'; version = '0.0.0'; private = $true } |
        ConvertTo-Json | Set-Content -LiteralPath package.json
    $packages = Get-Content -LiteralPath (Join-Path $Tarballs 'packages.json') -Raw | ConvertFrom-Json
    $archives = @($packages | ForEach-Object { Join-Path $Tarballs $_.filename })
    Invoke-Checked npm (@('install', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund',
        'react@19.1.0', 'react-native@0.81.5', 'react-native-windows@0.81.4',
        '@react-native/metro-config@0.81.5', '@react-native/babel-preset@0.81.5',
        '@babel/core', '@react-native-community/cli@20.0.0') + $archives)

    $cli = 'node_modules/react-native/cli.js'
    Invoke-Checked node @($cli, 'init-windows', '--template', 'cpp-app', '--name', $project,
        '--namespace', $project, '--overwrite', '--no-telemetry')
    Invoke-Checked node @($cli, 'autolink-windows', '--sln', "windows/$project.sln",
        '--proj', "windows/$project/$project.vcxproj")
    $autolink = Get-Content -LiteralPath "windows/$project/AutolinkedNativeModules.g.cpp" -Raw
    foreach ($module in 'SupramarkMarkdownNative', 'GraphvizNative', 'SupramarkD2Native',
        'SupramarkMermaidNative', 'SupramarkPlantumlNative') {
        if (-not $autolink.Contains("$module" + '::ReactPackageProvider')) {
            throw "Windows autolinking omitted $module from the tarball consumer."
        }
    }

    Invoke-Checked msbuild @("windows/$project.sln", '-restore', "-t:$project",
        '-p:RestorePackagesConfig=true',
        '-p:Configuration=Release', '-p:Platform=x64', '-p:PlatformToolset=v143',
        '-p:WindowsTargetPlatformVersion=10.0.26100.0', '-p:TargetPlatformVersion=10.0.26100.0',
        '-p:ShouldUnsetParentConfigurationAndPlatform=false', '-p:UseExperimentalNuget=false',
        '-p:UseBundle=false', '-p:RunCodegenWindows=false', '-p:WindowsPackageType=None',
        '-p:AppxPackage=false', '-p:AppxGeneratePriEnabled=false', '-p:SkipAppxManifestValidation=true',
        '-p:EnableMsixTooling=false', '-p:MsixPackageSupport=false', '-p:WindowsAppSDKSelfContained=true',
        '-p:EnableCoreMrtTooling=false', '-m:3', '-nologo', '-verbosity:minimal')

    foreach ($library in 'supramark_markdown_native.dll', 'graphviz_api.dll', 'supramark_d2_native.dll',
        'supramark_mermaid_native.dll', 'supramark_plantuml_native.dll') {
        if (-not (Test-Path -LiteralPath "windows/x64/Release/$library" -PathType Leaf)) {
            throw "The installed Windows consumer did not deploy $library."
        }
    }
}
finally {
    Pop-Location
}
