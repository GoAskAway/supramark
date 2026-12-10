param(
    [Parameter(Mandatory)] [string] $Tarballs,
    [Parameter(Mandatory)] [string] $Consumer
)

$ErrorActionPreference = 'Stop'
$Tarballs = (Resolve-Path -LiteralPath $Tarballs).Path
$null = New-Item -Path $Consumer -ItemType Directory
$Consumer = (Resolve-Path -LiteralPath $Consumer).Path
$project = 'SupramarkNpmSmoke'

function Invoke-Checked([string] $Command, [string[]] $Arguments) {
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command failed with exit code $LASTEXITCODE." }
}

function Test-Consumer([string] $Executable, [string] $ResultFile) {
    $previous = $env:SUPRAMARK_WINDOWS_SMOKE_RESULT
    $env:SUPRAMARK_WINDOWS_SMOKE_RESULT = $ResultFile
    $process = $null
    try {
        $directory = Split-Path -Parent $Executable
        $process = Start-Process -FilePath $Executable -WorkingDirectory $directory -WindowStyle Hidden -PassThru
        $deadline = [DateTime]::UtcNow.AddSeconds(90)
        $result = $null
        while ([DateTime]::UtcNow -lt $deadline) {
            $result = Get-Content -LiteralPath $ResultFile -Raw -ErrorAction SilentlyContinue
            if ($result -and $result.EndsWith([char]10)) { break }
            if ($process.HasExited) { throw "The RNW consumer exited with code $($process.ExitCode) before reporting a result." }
            Start-Sleep -Seconds 1
        }
        if ($result -notlike 'SUPRAMARK_WINDOWS_SMOKE_PASSED*') {
            throw "The RNW consumer did not pass the JavaScript runtime check. Result: $result"
        }
        Write-Output $result.TrimEnd()
    }
    finally {
        if ($process -and -not $process.HasExited) { Stop-Process -InputObject $process }
        $env:SUPRAMARK_WINDOWS_SMOKE_RESULT = $previous
    }
}

Push-Location -LiteralPath $Consumer
try {
    @{ name = 'supramark-npm-windows-smoke'; version = '0.0.0'; private = $true } |
        ConvertTo-Json | Set-Content -LiteralPath package.json
    @{ name = $project; displayName = $project } | ConvertTo-Json | Set-Content -LiteralPath app.json
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'npm-release-windows-smoke.js') -Destination index.js
    $packages = Get-Content -LiteralPath (Join-Path $Tarballs 'packages.json') -Raw | ConvertFrom-Json
    $archives = @($packages | ForEach-Object { Join-Path $Tarballs $_.filename })
    Invoke-Checked npm (@('install', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund',
        'react@19.1.0', 'react-native@0.81.5', 'react-native-windows@0.81.4',
        '@react-native/metro-config@0.81.5', '@react-native/babel-preset@0.81.5',
        '@babel/core', '@react-native-community/cli@20.0.0') + $archives)

    $cli = 'node_modules/react-native/cli.js'
    Invoke-Checked node @($cli, 'init-windows', '--template', 'cpp-app', '--name', $project,
        '--namespace', $project, '--overwrite', '--no-telemetry')
    Add-Content -LiteralPath metro.config.js -Value @'

// Add the out-of-tree Windows platform to Metro's default mobile resolver.
module.exports = mergeConfig(module.exports, {
  resolver: {
    platforms: [...new Set([...module.exports.resolver.platforms, 'windows'])],
    resolveRequest(context, name, platform) {
      const target = platform === 'windows' && (name === 'react-native' || name.startsWith('react-native/'))
        ? name.replace(/^react-native/, 'react-native-windows')
        : name;
      return context.resolveRequest(context, target, platform);
    },
  },
});
'@
    $projectFolder = Join-Path 'windows' $project
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'npm-release-windows-logger.h') -Destination $projectFolder
    $appFile = Join-Path $projectFolder "$project.cpp"
    $app = Get-Content -LiteralPath $appFile -Raw
    $include = '#include "NativeModules.h"'
    $settings = 'auto settings{reactNativeWin32App.ReactNativeHost().InstanceSettings()};'
    if (-not $app.Contains($include) -or -not $app.Contains($settings)) {
        throw 'The cpp-app template changed. Update the smoke result logger injection.'
    }
    $app = $app.Replace($include, $include + [Environment]::NewLine + '#include "npm-release-windows-logger.h"')
    $app = $app.Replace($settings, $settings + [Environment]::NewLine + '  settings.NativeLogger(WriteSupramarkSmokeResult);')
    Set-Content -LiteralPath $appFile -Value $app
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
        '-p:WindowsAppSDKSelfContained=true', '-m:3', '-nologo', '-verbosity:minimal')

    foreach ($library in 'supramark_markdown_native.dll', 'graphviz_api.dll', 'supramark_d2_native.dll',
        'supramark_mermaid_native.dll', 'supramark_plantuml_native.dll') {
        if (-not (Test-Path -LiteralPath "windows/x64/Release/$library" -PathType Leaf)) {
            throw "The installed Windows consumer did not deploy $library."
        }
    }
    $exe = (Resolve-Path -LiteralPath "windows/x64/Release/$project.exe").Path
    Test-Consumer $exe (Join-Path $Consumer 'smoke-result.txt')
}
finally {
    Pop-Location
}
