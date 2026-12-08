$ErrorActionPreference = 'Continue'
# Install directory = this script's folder; source repo root can be overridden by EVERYTHING_ROOT.
$WS   = $PSScriptRoot
if ($env:EVERYTHING_ROOT) { $ROOT = $env:EVERYTHING_ROOT } else { $ROOT = Join-Path (Split-Path $WS -Parent) 'everything' }
$ROOT = [System.IO.Path]::GetFullPath($ROOT)
$NSSM = Join-Path $WS 'tools\nssm-2.24\win64\nssm.exe'
$NODE = (Get-Command node.exe -ErrorAction Stop).Source
$SRC  = Join-Path $ROOT 'src'
$LOGS = Join-Path $WS 'service-logs'

if (-not (Test-Path $SRC)) { Write-Host "[X] everything source not found: $SRC"; exit 1 }
if (-not (Test-Path $LOGS)) { New-Item -ItemType Directory -Path $LOGS | Out-Null }
if (-not (Test-Path $NSSM)) { Write-Host "[X] nssm.exe missing: $NSSM (see README for download)"; exit 1 }
Write-Host "NODE = $NODE"
Write-Host "ROOT = $ROOT"

function New-EverythingService {
  param(
    [string]$Name,
    [string]$Display,
    [string]$Desc,
    [string]$AppArgs,
    [string]$Dir,
    [string]$LogPrefix,
    [string]$StartType = 'SERVICE_DEMAND_START'
  )
  & $NSSM stop $Name 2>&1 | Out-Null
  & $NSSM remove $Name confirm 2>&1 | Out-Null
  & $NSSM install $Name $NODE $AppArgs 2>&1 | Out-Null
  $installedArgs = (& $NSSM get $Name AppParameters 2>&1) -join ' '
  if ($installedArgs -ne $AppArgs) {
    Write-Host "  [X] $Name AppParameters mismatch: '$installedArgs'"
  }
  & $NSSM set $Name AppDirectory $Dir | Out-Null
  & $NSSM set $Name DisplayName $Display | Out-Null
  & $NSSM set $Name Description $Desc | Out-Null
  & $NSSM set $Name Start $StartType | Out-Null
  & $NSSM set $Name AppStdout (Join-Path $LOGS "$LogPrefix.out.log") | Out-Null
  & $NSSM set $Name AppStderr (Join-Path $LOGS "$LogPrefix.err.log") | Out-Null
  & $NSSM set $Name AppRotateFiles 1 | Out-Null
  & $NSSM set $Name AppRotateBytes 10485760 | Out-Null
  & $NSSM set $Name AppThrottle 1500 | Out-Null
  Write-Host ("  {0,-24} {1}" -f $Name, (& $NSSM status $Name))
}

Write-Host '=== 1/4 cleanup: autostart entry + old processes ==='
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'EverythingLocalSite' -ErrorAction SilentlyContinue
foreach ($port in 8099, 5231, 5173) {
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
    if ($p -and $p.Name -eq 'node.exe') {
      Write-Host "  kill node.exe PID $($p.ProcessId) on port $port"
      Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }
}
Start-Sleep -Seconds 1
Write-Host '  done'

Write-Host '=== 2/4 EverythingMain ==='
New-EverythingService -Name 'EverythingMain' `
  -Display 'Everything Main Site (offline, 8099)' `
  -Desc  'HeyPuter/everything local offline site http://127.0.0.1:8099/' `
  -AppArgs "$WS\everything-server.mjs --port 8099 --offline" `
  -Dir   $WS -LogPrefix 'main' -StartType 'SERVICE_AUTO_START'

Write-Host '=== 3/4 EverythingNotes ==='
New-EverythingService -Name 'EverythingNotes' `
  -Display 'Everything Notes Dev Server (5231)' `
  -Desc  'notes app Vite dev server http://127.0.0.1:5231/' `
  -AppArgs "$SRC\notes\node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5231 --strictPort" `
  -Dir   "$SRC\notes" -LogPrefix 'notes'

Write-Host '=== 4/4 EverythingSpreadsheet ==='
New-EverythingService -Name 'EverythingSpreadsheet' `
  -Display 'Everything Spreadsheet Dev Server (5173)' `
  -Desc  'spreadsheet app Vite dev server http://127.0.0.1:5173/' `
  -AppArgs "$SRC\spreadsheet\node_modules\vite\bin\vite.js --host 127.0.0.1 --port 5173 --strictPort" `
  -Dir   "$SRC\spreadsheet" -LogPrefix 'spreadsheet'

Write-Host ''
Write-Host 'Installed: EverythingMain = Auto (starts on boot); Notes / Spreadsheet = Manual.'
Get-Service EverythingMain, EverythingNotes, EverythingSpreadsheet | Format-Table Name, Status, StartType -AutoSize

Write-Host '=== starting EverythingMain ==='
Start-Service EverythingMain
Start-Sleep -Seconds 3
try {
  $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8099/' -UseBasicParsing -TimeoutSec 8
  Write-Host ("  http://127.0.0.1:8099/ -> " + $r.StatusCode)
} catch {
  Write-Host ("  [X] main site not reachable: " + $_.Exception.Message)
  Get-Content (Join-Path $LOGS 'main.err.log') -Tail 20 -ErrorAction SilentlyContinue
}
Get-Service EverythingMain, EverythingNotes, EverythingSpreadsheet | Format-Table Name, Status, StartType -AutoSize
