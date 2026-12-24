# Rosa AI installer for Windows. No administrator rights required.
#   irm https://raw.githubusercontent.com/RambodTaati/Rosa-AI/main/install.ps1 | iex

$ErrorActionPreference = 'Stop'
$Owner = 'RambodTaati'
$Repo = 'Rosa-AI'
$InstallRoot = if ($env:ROSA_INSTALL_ROOT) { $env:ROSA_INSTALL_ROOT } else { Join-Path $env:LOCALAPPDATA 'Rosa AI' }

function Get-Download([string]$Url, [string]$OutFile) {
  Invoke-WebRequest -Uri $Url -OutFile $OutFile -UseBasicParsing
}

function Get-Sha256([string]$Path) {
  return (Get-FileHash -Algorithm SHA256 -Path $Path).Hash.ToLowerInvariant()
}

$api = "https://api.github.com/repos/$Owner/$Repo/releases/latest"
$release = Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'Rosa-AI-install' }
$assets = @($release.assets)
$setup = $assets | Where-Object { $_.name -like '*windows-x64-setup.exe' } | Select-Object -First 1
$portable = $assets | Where-Object { $_.name -like '*windows-x64-portable.exe' } | Select-Object -First 1
$sums = $assets | Where-Object { $_.name -eq 'SHA256SUMS' } | Select-Object -First 1
$chosen = if ($setup) { $setup } elseif ($portable) { $portable } else { $null }
if (-not $chosen) { throw 'The latest release has no Windows setup or portable build.' }
if (-not $sums) { throw 'The latest release has no SHA256SUMS file.' }

$work = Join-Path $env:TEMP ("rosa-ai-install-" + [guid]::NewGuid().ToString('n'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
  $assetPath = Join-Path $work $chosen.name
  $sumsPath = Join-Path $work 'SHA256SUMS'
  Get-Download $chosen.browser_download_url $assetPath
  Get-Download $sums.browser_download_url $sumsPath
  $expected = ''
  foreach ($line in Get-Content $sumsPath) {
    if ($line -match '([0-9a-fA-F]{64})\s+\*?(.+)$' -and $Matches[2].Trim() -eq $chosen.name) {
      $expected = $Matches[1].ToLowerInvariant()
    }
  }
  if (-not $expected) { throw "SHA256SUMS has no entry for $($chosen.name)." }
  $actual = Get-Sha256 $assetPath
  if ($actual -ne $expected) { throw "SHA-256 mismatch for $($chosen.name)." }

  $dataDir = Join-Path $InstallRoot 'data'
  if (Test-Path $dataDir) {
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $backup = Join-Path $dataDir "upgrade-backups\$stamp"
    New-Item -ItemType Directory -Path $backup -Force | Out-Null
    Get-ChildItem -Force $dataDir | Where-Object { $_.Name -ne 'upgrade-backups' } | ForEach-Object {
      Copy-Item -Path $_.FullName -Destination (Join-Path $backup $_.Name) -Recurse -Force
    }
    Write-Host "Backed up data to $backup"
  }

  New-Item -ItemType Directory -Path $InstallRoot -Force | Out-Null
  if ($setup) {
    $setupArgs = "/S /D=$InstallRoot"
    $proc = Start-Process -FilePath $assetPath -ArgumentList $setupArgs -Wait -PassThru
    if ($proc.ExitCode -ne 0) { throw "Setup exited with code $($proc.ExitCode)." }
  } else {
    Copy-Item $assetPath (Join-Path $InstallRoot 'rosa.exe') -Force
  }

  $exe = Join-Path $InstallRoot 'rosa.exe'
  if (-not (Test-Path $exe)) {
    $found = Get-ChildItem -Path $InstallRoot -Filter 'rosa.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $exe = $found.FullName }
  }
  if (-not (Test-Path $exe)) { throw "rosa.exe was not found in $InstallRoot." }

  $shell = New-Object -ComObject WScript.Shell
  $startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Rosa AI.lnk'
  $desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Rosa AI.lnk'
  foreach ($linkPath in @($startMenu, $desktop)) {
    $link = $shell.CreateShortcut($linkPath)
    $link.TargetPath = $exe
    $link.WorkingDirectory = $InstallRoot
    $link.Save()
  }
  Write-Host "Rosa AI installed to $InstallRoot"
} finally {
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
