# Configure only a newly extracted portable OBS tree with a synthetic color
# source and a local x264 Matroska output. No streaming service is configured.
function Initialize-SmokeRecording([string]$ObsRoot, [string]$FixtureDir) {
    $config = Join-Path $ObsRoot 'config/obs-studio'
    $profile = Join-Path $config 'basic/profiles/Acceptance'
    $scenes = Join-Path $config 'basic/scenes'
    $video = Join-Path $FixtureDir 'video'
    foreach ($dir in @($profile,$scenes,$video)) { $null = New-Item -ItemType Directory -Force -Path $dir }
    $scriptFile = Join-Path $FixtureDir 'recording.lua'
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'recording.lua') -Destination $scriptFile
    $globalSettings = @"
[Basic]
Profile=Acceptance
ProfileDir=Acceptance
ConfigOnNewProfile=false
SceneCollection=Acceptance
SceneCollectionFile=Acceptance
[General]
FirstRun=true
EnableAutoUpdates=false
Pre19Defaults=false
Pre21Defaults=false
Pre23Defaults=false
Pre24.1Defaults=false
"@
    foreach ($name in @('global.ini','user.ini')) { [IO.File]::WriteAllText((Join-Path $config $name), $globalSettings) }
    $profileIni = @"
[General]
Name=Acceptance
[Output]
Mode=Simple
[SimpleOutput]
FilePath=$($video.Replace('\','/'))
RecFormat2=mkv
RecQuality=Small
RecEncoder=x264
RecRB=false
[Video]
BaseCX=320
BaseCY=180
OutputCX=320
OutputCY=180
FPSType=0
FPSCommon=30
"@
    [IO.File]::WriteAllText((Join-Path $profile 'basic.ini'), $profileIni)
    $scene = 'Offline color fixture'
    $color = 'Synthetic green'
    $sourceId = [guid]::NewGuid().ToString()
    $sceneId = [guid]::NewGuid().ToString()
    $collection = @{
        name = 'Acceptance'; current_scene = $scene; current_program_scene = $scene
        scene_order = @(@{name = $scene}); sources = @(
            @{ name=$color; uuid=$sourceId; id='color_source'; versioned_id='color_source_v3';
                settings=@{width=320; height=180; color=[uint32]4280332336} },
            @{ name=$scene; uuid=$sceneId; id='scene'; versioned_id='scene'; settings=@{id_counter=1; items=@(
                @{ name=$color; source_uuid=$sourceId; id=1; visible=$true; scale=@{x=1.0;y=1.0}; pos=@{x=0.0;y=0.0} }
            )}}
        ); modules = @{'scripts-tool' = @(@{path=$scriptFile.Replace('\','/'); settings=@{}})}
    }
    [IO.File]::WriteAllText((Join-Path $scenes 'Acceptance.json'), (ConvertTo-Json $collection -Depth 9))
}

function Read-SmokeRecording([string]$FixtureDir) {
    $eventFile = Join-Path $FixtureDir 'recording.events'
    if (-not (Test-Path -LiteralPath $eventFile)) { return }
    $lines = @(Get-Content -LiteralPath $eventFile)
    $start = @($lines -match '^started,')
    $stops = @($lines -match '^stopped,')
    $samples = @($lines -match '^frames,\d+,\d+$')
    if ($start.Count -gt 1 -or @($lines -match '^(paused|streaming),').Count -gt 0) { throw 'OBS fixture recording was interrupted or streamed.' }
    if ($samples.Count -eq 0 -or $start.Count -ne 1) { return }
    $last = $samples[-1].Split(',')
    [pscustomobject]@{ started = [long]$start[0].Split(',')[1]; sampled = [long]$last[1]; frames = [int]$last[2]; stops = $stops.Count }
}
