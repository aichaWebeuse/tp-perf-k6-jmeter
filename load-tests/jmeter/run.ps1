# Lance un scenario JMeter contre sut-api (version Windows / PowerShell)
# Usage depuis la racine du depot :
#   powershell -ExecutionPolicy Bypass -File load-tests\jmeter\run.ps1 smoke
param(
  [ValidateSet('smoke', 'ramp-up', 'spike')]
  [string]$Scenario = 'smoke'
)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Run([string]$Label, [scriptblock]$Cmd) {
  Write-Host ">> $Label" -ForegroundColor Cyan
  & $Cmd
  if ($LASTEXITCODE -ne 0) { Write-Host "Echec : $Label (code $LASTEXITCODE)" -ForegroundColor Red; exit $LASTEXITCODE }
}

$ts  = Get-Date -Format 'yyyyMMdd-HHmmss'
$out = "$Scenario-$ts"

Run 'Demarrage de sut-api + Prometheus + Grafana' { docker compose -f docker-compose.yml up -d --build }
Run 'Construction de l''image JMeter (+ plugin)'  { docker compose -f docker-compose.yml --profile runner build jmeter }

Write-Host '>> Attente de sut-api...' -ForegroundColor Cyan
for ($i = 0; $i -lt 30; $i++) {
  try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:3000/metrics | Out-Null; break }
  catch { Start-Sleep -Seconds 1 }
}

Run "Execution JMeter : $Scenario (mode non-GUI)" {
  docker compose -f docker-compose.yml --profile runner run --rm jmeter `
    -n -t "plans/$Scenario.jmx" -q user.properties `
    -Jhost=sut-api -Jport=3000 `
    -l "results/$out.jtl" -j "results/$out.log" `
    -e -o "reports/$out"
}

$report = Join-Path $PSScriptRoot "reports\$out\index.html"
Write-Host ">> Rapport : $report" -ForegroundColor Green

if (Get-Command node -ErrorAction SilentlyContinue) {
  node check-thresholds.js "reports/$out" $Scenario
} else {
  docker run --rm -v "${PSScriptRoot}:/w" -w /w node:22-alpine node check-thresholds.js "reports/$out" $Scenario
}
$code = $LASTEXITCODE
Start-Process $report   # ouvre le rapport dans le navigateur
exit $code
