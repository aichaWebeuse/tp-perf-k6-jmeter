# Usage depuis la racine du depot :
#   powershell -ExecutionPolicy Bypass -File load-tests\jmeter\run.ps1 smoke
# Prerequis : Docker Desktop + Docker Compose >= 2.20. node est facultatif (repli sur une image Docker).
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

# Commande native sans sortie, rend $true si elle reussit.
# Sous PowerShell 5.1, rediriger stderr avec $ErrorActionPreference = 'Stop'
# transforme la moindre ligne d'erreur en exception : on repasse en 'Continue' ici.
function Silencieux([scriptblock]$Cmd) {
  $ErrorActionPreference = 'Continue'
  & $Cmd *> $null
  return ($LASTEXITCODE -eq 0)
}

# include: (reutilisation du compose k6) n'existe qu'a partir de Docker Compose 2.20
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Host 'Docker introuvable : installer et lancer Docker Desktop.' -ForegroundColor Red; exit 2
}
$ErrorActionPreference = 'Continue'
$v = "$(docker compose version --short 2>$null)" -replace '^v', '' -replace '[^0-9.].*$', ''
$ErrorActionPreference = 'Stop'
if (-not $v -or [version]$v -lt [version]'2.20') {
  Write-Host "Docker Compose >= 2.20 requis (directive include:), trouve : $(if ($v) { $v } else { 'aucun' })" -ForegroundColor Red; exit 2
}

$ts  = Get-Date -Format 'yyyyMMdd-HHmmss'
$out = "$Scenario-$ts"

Run 'Demarrage de sut-api + Prometheus + Grafana' { docker compose -f docker-compose.yml up -d --build }
Run 'Construction de l''image JMeter (+ plugin)'  { docker compose -f docker-compose.yml --profile runner build jmeter }

# Verifie DEPUIS le reseau Docker, a l'adresse exacte que JMeter va viser.
Write-Host '>> Attente de sut-api...' -ForegroundColor Cyan
$pret = $false
for ($i = 0; $i -lt 30 -and -not $pret; $i++) {
  $pret = Silencieux { docker compose -f docker-compose.yml --profile runner run --rm --no-deps --entrypoint curl jmeter -sf -o /dev/null http://sut-api:3000/metrics }
  if (-not $pret) { Start-Sleep -Seconds 1 }
}
if (-not $pret) { Write-Host 'sut-api ne repond pas sur http://sut-api:3000 apres 30 essais : test annule.' -ForegroundColor Red; exit 1 }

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
