param([string]$Version, [switch]$Rc)

& {
  param([string]$Version, [bool]$Rc)
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  Import-Module Microsoft.PowerShell.Management, Microsoft.PowerShell.Utility
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  function Get-EtaUrl([string]$Url, [string]$Accept, [string]$OutFile, [switch]$AllowMissing) {
    $headers = @{ Accept = $Accept }
    if ($token -and $Url.StartsWith("$origin/")) { $headers['Authorization'] = "Bearer $token" }
    try {
      Invoke-WebRequest -Uri $Url -Headers $headers -UserAgent 'eta-install' -OutFile $OutFile -PassThru -UseBasicParsing
    }
    catch {
      if ($AllowMissing -and [int]$_.Exception.Response.StatusCode -eq 404) { return }
      throw "eta install: could not download ${Url}: $($_.Exception.Message)"
    }
  }

  function Read-EtaJson([string]$Path) {
    Get-Content -Raw -LiteralPath $Path | ConvertFrom-Json
  }

  function Select-EtaHost($Releases) {
    foreach ($release in $Releases) {
      if ($release.tag_name -notmatch '^v\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$' -or $release.draft) { continue }
      if ($Rc -or (-not $release.prerelease -and $release.tag_name -notmatch '-')) { $release.tag_name }
    }
  }

  function Get-EtaOrder([string]$Tag) {
    $core, $pre = $Tag.Substring(1) -split '-', 2
    $key = -join ($core -split '\.' | ForEach-Object { $_.PadLeft(10, '0') })
    if ($null -eq $pre) { return "$key~" }
    foreach ($part in $pre -split '\.') {
      $key += $(if ($part -match '^\d+$') { '!0' + $part.PadLeft(10, '0') } else { "!1$part" })
    }
    $key
  }

  function Find-EtaLatestTag {
    $list = Join-Path $work 'list'
    $json = 'application/vnd.github+json'
    $tags = @()
    if (-not $Rc -and (Get-EtaUrl "$api/releases/latest" $json $list -AllowMissing)) { $tags = @(Select-EtaHost (Read-EtaJson $list)) }
    $url = "$api/releases?per_page=100"
    for ($page = 0; $tags.Count -eq 0 -and $url -and $page -lt 10; $page++) {
      $answer = Get-EtaUrl $url $json $list
      $tags = @(Select-EtaHost (Read-EtaJson $list))
      $url = if ("$($answer.Headers['Link'])" -match '<([^>]+)>\s*;\s*rel="next"') { $Matches[1] }
    }
    if ($tags.Count -eq 0) { throw "eta install: $api has no host release (a v* tag); name one with -Version" }
    $keys = [string[]]($tags | ForEach-Object { Get-EtaOrder $_ })
    $sorted = [string[]]$tags
    [Array]::Sort($keys, $sorted, [StringComparer]::Ordinal)
    $sorted[-1]
  }

  function Get-EtaAsset($Release, [string]$Name) {
    $asset = @($Release.assets | Where-Object { $_.name -ceq $Name })
    if ($asset.Count -eq 0) { throw "eta install: $($Release.tag_name) has no $Name" }
    Get-EtaUrl $asset[0].url 'application/octet-stream' (Join-Path $work $Name) | Out-Null
  }

  function Get-EtaVersion([string]$Path) {
    $ErrorActionPreference = 'Continue'
    try {
      $global:LASTEXITCODE = 0
      $text = & $Path --version 2>$null
      if ($LASTEXITCODE -eq 0) { "$text" }
    }
    catch { }
  }

  function Expand-EtaGzip([string]$Name) {
    $source = [IO.File]::OpenRead((Join-Path $work "$Name.gz"))
    try {
      $length = New-Object byte[] 4
      $source.Position = [Math]::Max(0, $source.Length - 4)
      [void]$source.Read($length, 0, 4)
      $source.Position = 0
      $target = [IO.File]::Create((Join-Path $work $Name))
      try {
        (New-Object IO.Compression.GZipStream($source, [IO.Compression.CompressionMode]::Decompress)).CopyTo($target)
        if ($target.Length % 4GB -ne [BitConverter]::ToUInt32($length, 0)) { throw 'the file is cut short.' }
      }
      finally { $target.Dispose() }
    }
    catch { throw "eta install: could not unpack $Name.gz; nothing was changed. $($_.Exception.Message)" }
    finally { $source.Dispose() }
  }

  function Assert-EtaHash([string]$Name) {
    $path = Join-Path $work $Name
    $expected = foreach ($line in Get-Content -LiteralPath (Join-Path $work 'SHA256SUMS')) {
      if ($line -match '^([0-9a-fA-F]{64}) [ *](.+)$' -and $Matches[2] -ceq $Name) { $Matches[1] }
    }
    $stream = [IO.File]::OpenRead($path)
    try { $actual = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($stream)) -replace '-' }
    finally { $stream.Dispose() }
    if ($actual -ne $expected) { throw "eta install: $Name does not match SHA256SUMS; nothing was changed" }
  }

  function Assert-EtaRuns([string]$Name) {
    if (-not (Get-EtaVersion (Join-Path $work $Name))) { throw "eta install: the downloaded $Name does not run on this computer; nothing was changed" }
  }

  $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  if ($env:OS -ne 'Windows_NT') { throw 'eta install: this is not Windows: run install.sh instead' }
  if ($arch -ne 'AMD64') { throw "eta install: there is no build for Windows on $arch, only windows-x64" }

  if ($Rc -and $Version) {
    throw @'
eta install: usage: install.ps1 [-Rc | -Version <version>]
-Rc installs the newest release or release candidate. Piped:
  & ([scriptblock]::Create((irm https://raw.githubusercontent.com/0xfe-project/eta/main/scripts/install/install.ps1))) -Rc
'@
  }
  $tag = if ($Version) { 'v' + ($Version -replace '^v') }
  if ($tag -and $tag -notmatch '^v[0-9A-Za-z.-]+$') { throw "eta install: not a version: $Version" }

  $repository = if ($env:ETA_RELEASES_URL) { $env:ETA_RELEASES_URL } else { '0xfe-project/eta' }
  if ($repository -match '[@?#]') { throw 'eta install: ETA_RELEASES_URL cannot carry a login, a query or a fragment: give a token in ETA_RELEASES_TOKEN' }
  $api = if ($repository -match '^https://github\.com/(.+)$') { "https://api.github.com/repos/$($Matches[1])" }
  elseif ($repository -match '^https?://') { $repository }
  else { "https://api.github.com/repos/$repository" }
  $api = $api.TrimEnd('/')
  $origin = [regex]::Match($api, '^https?://[^/]+').Value
  $token = if ($origin -ne 'https://api.github.com') { $env:ETA_RELEASES_TOKEN }
  elseif ($env:GH_TOKEN) { $env:GH_TOKEN }
  else { $env:GITHUB_TOKEN }
  if ($token -and $token -notmatch '^[A-Za-z0-9._~+/=-]+$') { throw 'eta install: the token in the environment has characters a token cannot have' }

  $bin = Join-Path $env:USERPROFILE '.eta\bin'
  New-Item -ItemType Directory -Force -Path $bin | Out-Null
  $work = Join-Path $bin ".install.$([Guid]::NewGuid().ToString('N'))"
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    if (-not $tag) { $tag = Find-EtaLatestTag }
    $releaseFile = Join-Path $work 'release'
    Get-EtaUrl "$api/releases/tags/$tag" 'application/vnd.github+json' $releaseFile | Out-Null
    $release = Read-EtaJson $releaseFile
    $number = $tag.Substring(1)
    $eta = Join-Path $bin 'eta.exe'
    $etaHost = Join-Path $bin 'eta-host.exe'
    $newHost = -not (Test-Path -LiteralPath $etaHost)
    Get-EtaAsset $release 'SHA256SUMS'
    Get-EtaAsset $release 'eta-windows-x64.exe.gz'
    Assert-EtaHash 'eta-windows-x64.exe.gz'
    Expand-EtaGzip 'eta-windows-x64.exe'
    Assert-EtaRuns 'eta-windows-x64.exe'
    if ($newHost) {
      Get-EtaAsset $release 'eta-host-windows-x64.exe'
      Assert-EtaHash 'eta-host-windows-x64.exe'
      Assert-EtaRuns 'eta-host-windows-x64.exe'
    }

    if ($newHost) { Move-Item -LiteralPath (Join-Path $work 'eta-host-windows-x64.exe') -Destination $etaHost }
    $old = "$eta.$([Guid]::NewGuid().ToString('N')).old"
    try {
      $downloaded = Join-Path $work 'eta-windows-x64.exe'
      if (Test-Path -LiteralPath $eta) {
        (Get-Item -LiteralPath $eta -Force).IsReadOnly = $false
        Unblock-File -LiteralPath $eta
        [IO.File]::Replace($downloaded, $eta, $old)
      }
      else { Move-Item -LiteralPath $downloaded -Destination $eta }
    }
    catch {
      $reason = $_.Exception.GetBaseException().Message
      if (Test-Path -LiteralPath $old) {
        try { Move-Item -LiteralPath $old -Destination $eta }
        catch { throw "eta install: could not replace ${eta}: $reason The one that was there is now $old." }
      }
      throw "eta install: could not replace ${eta}: $reason"
    }
    Get-ChildItem -LiteralPath $bin -Filter 'eta.exe.*.old' | Remove-Item -Force -ErrorAction SilentlyContinue

    Write-Host "Installed eta $number to $eta"
    if ($newHost) { Write-Host "Installed eta-host $number to $etaHost" }
    else {
      $installed = Get-EtaVersion $etaHost
      if ($installed -match "^eta-host $([regex]::Escape($number))( |$)") { Write-Host "$etaHost is already $number" }
      elseif ($installed -like 'eta-host *') {
        Write-Warning "$etaHost was left as it is ($installed), and eta is now $number. Upgrade it with ``eta-host upgrade``, which backs up the database first."
      }
      else { Write-Warning "$etaHost does not run and was left as it is: delete it and run the installer again." }
    }
    if (($env:Path -split ';' | ForEach-Object { $_.TrimEnd('\') }) -notcontains $bin) {
      Write-Host "$bin is not on your PATH. For this window:"
      Write-Host "  `$env:Path = `"$bin;`$env:Path`""
      Write-Host "To keep it, add $bin to Path under 'Edit environment variables for your account'."
    }
  }
  finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
} $Version $Rc.IsPresent
