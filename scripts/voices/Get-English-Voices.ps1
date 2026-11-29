param([string]$Destination = (Join-Path $PSScriptRoot 'Folio-English.foliovoice'))
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem
$outPath = [IO.Path]::GetFullPath($Destination)
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$token = [Guid]::NewGuid().ToString('N')
$stage = Join-Path $tempRoot "folio-voices-$token"
$archive = Join-Path ([IO.Path]::GetDirectoryName($outPath)) "folio-$token.tmp"
[void][IO.Directory]::CreateDirectory($stage)
try {
    Write-Host 'Getting the English narrator catalog from KittenML...'
    $repo = 'https://huggingface.co/KittenML/kitten-tts-2-nano'
    $revision = (Invoke-RestMethod 'https://huggingface.co/api/models/KittenML/kitten-tts-2-nano' -TimeoutSec 45).sha
    if ($revision -notmatch '^[a-fA-F0-9]{40}$') { throw 'Missing model revision.' }
    function Get-Asset([string]$Remote, [string]$Name, [int]$Limit) {
        if ($Remote -notmatch '^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*$' -or $Remote.Contains('..')) { throw "Invalid path for $Name" }
        $local = Join-Path $stage $Name
        Write-Host "Downloading $Name..."
        Invoke-WebRequest -UseBasicParsing "$repo/resolve/$revision/$Remote" -OutFile $local -TimeoutSec 180
        $length = (Get-Item -LiteralPath $local).Length
        if ($length -le 0 -or $length -gt $Limit) { throw "Unexpected size for $Name" }
    }
    Get-Asset 'config.json' 'config.json' 1000000
    $config = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $stage 'config.json') | ConvertFrom-Json
    if (-not $config.voices.en.Count) { throw 'No English narrators in the catalog.' }
    $english = $config.languages.en
    $model = $english.model_files.int8
    if (!$model) { $model = $english.model_file }
    $vocab = $config.vocab
    if (!$vocab) { $vocab = 'vocab.json' }
    Get-Asset $model 'english.onnx' 25000000
    Get-Asset $english.voices 'voices.npz' 32000000
    Get-Asset $vocab 'vocab.json' 200000
    Get-Asset 'g2p/cmu_misaki_us.json' 'lexicon.json' 16000000
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $archive)
    if ([IO.File]::Exists($outPath)) {
        $backup = "$archive.bak"
        [IO.File]::Replace($archive, $outPath, $backup)
        [IO.File]::Delete($backup)
    }
    else { [IO.File]::Move($archive, $outPath) }
    Write-Host "Ready: $outPath"
    Write-Host 'In Margin Ant, open Read aloud, choose Import voice pack, and select this file.'
} finally {
    if ([IO.Path]::GetDirectoryName($stage).TrimEnd('\') -eq $tempRoot.TrimEnd('\') -and [IO.Path]::GetFileName($stage) -ceq "folio-voices-$token") {
        [IO.Directory]::Delete($stage, $true)
    }
    if ([IO.File]::Exists($archive)) { [IO.File]::Delete($archive) }
}
