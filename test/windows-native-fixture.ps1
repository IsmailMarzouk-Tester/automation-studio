# Builds only the bundled WPF project and checks its controls without displaying a window.
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$output = Join-Path $project ('runs\native-wpf-' + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $output | Out-Null
$config = Join-Path $output 'offline.config'
Set-Content -LiteralPath $config -Value '<configuration><packageSources><clear/></packageSources></configuration>' -Encoding ASCII
$isolated = @{
  DOTNET_CLI_HOME = (Join-Path $output 'cli-home')
  DOTNET_CLI_TELEMETRY_OPTOUT = '1'
  DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
  DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = '0'
  DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = 'true'
  MSBuildEnableWorkloadResolver = 'false'
  NUGET_PACKAGES = (Join-Path $output 'packages')
}
$previous = @{}
try {
  foreach ($name in $isolated.Keys) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $isolated[$name], 'Process')
  }
  function Publish-FixturePart($file, $target, $extra) {
    $options = @('publish', (Join-Path $project $file), '-c', 'Release', '--configfile', $config,
      '--artifacts-path', (Join-Path $output ("build-" + $target)), '-o', (Join-Path $output $target),
      '-p:NuGetAudit=false', '-p:UseSharedCompilation=false', '-v:q')
    if ($extra) { $options += $extra }
    & dotnet @options
    if ($LASTEXITCODE -ne 0) { throw "Could not build $target with the installed Windows targeting packs." }
  }
  Publish-FixturePart 'test/windows-fixture/FixtureChecks.csproj' 'checks' $null
  foreach ($variant in @('healthy', 'broken')) {
    $broken = $variant -eq 'broken'
    Publish-FixturePart 'fixtures/windows/native-app/StudioSettings.csproj' $variant ("-p:SimulateLostWrite=" + $broken.ToString().ToLowerInvariant())
    $result = Join-Path $output ("$variant.json")
    & dotnet (Join-Path $output 'checks/FixtureChecks.dll') (Join-Path $output "$variant/StudioSettings.dll") $result
    $verdict = $LASTEXITCODE
    if ($verdict -ne ([int]$broken)) { throw "Unexpected $variant result (exit $verdict)." }
    $cases = @(Get-Content -Raw -LiteralPath $result | ConvertFrom-Json)
    $failed = @($cases | Where-Object { -not $_.Passed })
    if ($cases.Count -ne 3 -or $failed.Count -ne ([int]$broken)) { throw "Unexpected comparison counts for $variant." }
    if ($broken -and ($failed[0].Journey -ne 'Save display name' -or $failed[0].Expected -ne 'Team QA' -or $failed[0].Actual -ne 'Original')) {
      throw 'The broken build failed a different comparison.'
    }
    Write-Output ("{0}: {1}/3 passed; {2}" -f $variant, (3 - $failed.Count), $result)
  }
} finally {
  foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
}
