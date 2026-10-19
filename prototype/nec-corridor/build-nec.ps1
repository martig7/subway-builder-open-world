param(
    [switch]$SkipDownloads,
    [switch]$SkipDemand,
    [switch]$SkipDepot,
    [string[]]$Tile
)

$ErrorActionPreference = 'Stop'
$prototypeRoot = $PSScriptRoot
$osmDirectory = Join-Path $prototypeRoot 'raw-data\osm'
$nyOsmDirectory = Join-Path $prototypeRoot '..\ny-state\raw-data\osm'
$mapCreatorSourceRoot = [System.IO.Path]::GetFullPath((Join-Path $prototypeRoot '..\..\map-creator\src'))
$image = 'kc-two-tile-depot:ef4ab40'
$sources = @((Get-Content -LiteralPath (Join-Path $prototypeRoot 'config\osm.sources.json') -Raw | ConvertFrom-Json).sources | ForEach-Object {
    @{ Name = $_.filename; Url = $_.url }
})

New-Item -ItemType Directory -Force -Path $osmDirectory | Out-Null
if (-not $SkipDownloads) {
    foreach ($source in $sources) {
        $destination = Join-Path $osmDirectory $source.Name
        if (-not (Test-Path -LiteralPath $destination -PathType Leaf)) {
            $reusable = Join-Path $nyOsmDirectory $source.Name
            if (Test-Path -LiteralPath $reusable -PathType Leaf) {
                Write-Host "Reusing pinned NY OSM extract $($source.Name)..."
                New-Item -ItemType HardLink -Path $destination -Target $reusable | Out-Null
                continue
            }
            Write-Host "Downloading $($source.Name) (resumable)..."
            & curl.exe --fail --location --retry 3 --continue-at - --output $destination $source.Url
            if ($LASTEXITCODE -ne 0) { throw "Download failed: $($source.Url)" }
        }
    }
}

$env:PYTHONPATH = Join-Path $prototypeRoot 'src'
if (-not $SkipDemand) {
    python -m nec_world_builder.cli build-demand
    if ($LASTEXITCODE -ne 0) { throw 'NEC demand build failed.' }
}

if (-not $SkipDepot) {
    if ($Tile) { $env:NEC_DEPOT_TILE_IDS = ($Tile -join ',') }
    & docker run --rm --memory 16g --cpus 8 `
        --volume "${prototypeRoot}:/work" `
        --volume "${mapCreatorSourceRoot}:/map-creator-src:ro" `
        --env 'PYTHONPATH=/map-creator-src' `
        --volume 'kc-two-tile-planetiler-data:/planetiler-data' `
        --env "NEC_DEPOT_TILE_IDS=$($Tile -join ',')" `
        $image python /work/depot/generate_nec.py
    if ($LASTEXITCODE -ne 0) { throw 'NEC Depot build failed.' }
    $basemapArguments = @{}
    if ($Tile) { $basemapArguments.Tile = $Tile }
    & (Join-Path $prototypeRoot 'tools\build-unified-basemaps.ps1') @basemapArguments
    if ($LASTEXITCODE -ne 0) { throw 'Unified NEC low-zoom basemap build failed.' }
}

# This is deliberately a splice after both expensive producers. It reuses the
# completed Depot roads and compact demand cohorts; it never reruns either.
if (-not $SkipDemand -and -not $SkipDepot -and -not $Tile) {
    python -m nec_world_builder.cli enrich-driving
    if ($LASTEXITCODE -ne 0) { throw 'NEC generated-road driving-time splice failed.' }
}
