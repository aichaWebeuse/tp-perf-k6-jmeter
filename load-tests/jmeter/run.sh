#!/usr/bin/env bash
# Lance un scénario JMeter contre sut-api, génère le rapport HTML et vérifie les seuils.
# Usage (depuis n'importe où) : ./load-tests/jmeter/run.sh [smoke|ramp-up|spike]
# Prérequis : Docker + Docker Compose >= 2.20. node est facultatif (repli sur une image Docker).
set -euo pipefail
cd "$(dirname "$0")"
# Git Bash (Windows) convertit les chemins POSIX passés à docker.exe (-w /w -> W:/) : on l'en empêche.
export MSYS_NO_PATHCONV=1
SCENARIO="${1:-smoke}"
[ -f "plans/$SCENARIO.jmx" ] || { echo "Scénario inconnu : $SCENARIO (smoke|ramp-up|spike)"; exit 2; }
TS="$(date +%Y%m%d-%H%M%S)"
OUT="$SCENARIO-$TS"
DC="docker compose -f docker-compose.yml"

# include: (réutilisation du compose k6) n'existe qu'à partir de Docker Compose 2.20
v="$(docker compose version --short 2>/dev/null || true)"; v="${v#v}"
maj="${v%%.*}"; min="$(echo "$v" | cut -d. -f2)"
if [ -z "$v" ] || [ "$maj" -lt 2 ] || { [ "$maj" -eq 2 ] && [ "$min" -lt 20 ]; }; then
  echo "Docker Compose >= 2.20 requis (directive include:), trouvé : ${v:-aucun}" >&2
  exit 2
fi

echo ">> Démarrage de sut-api + Prometheus + Grafana"
$DC up -d --build
$DC --profile runner build jmeter

# Vérifié DEPUIS le réseau Docker, à l'adresse exacte que JMeter va viser :
# aucune dépendance à curl sur la machine hôte.
echo ">> Attente de sut-api..."
pret=0
for _ in $(seq 1 30); do
  if $DC --profile runner run --rm --no-deps --entrypoint curl jmeter -sf -o /dev/null http://sut-api:3000/metrics >/dev/null 2>&1; then
    pret=1; break
  fi
  sleep 1
done
[ "$pret" = 1 ] || { echo "sut-api ne répond pas sur http://sut-api:3000 après 30 essais : test annulé." >&2; exit 1; }

echo ">> Exécution JMeter : $SCENARIO (mode non-GUI)"
# -n non-GUI | -t plan | -q propriétés | -l résultats bruts | -e -o rapport HTML
$DC --profile runner run --rm jmeter \
  -n -t "plans/$SCENARIO.jmx" -q user.properties \
  -Jhost=sut-api -Jport=3000 \
  -l "results/$OUT.jtl" -j "results/$OUT.log" \
  -e -o "reports/$OUT"

echo ">> Rapport : load-tests/jmeter/reports/$OUT/index.html"
if command -v node >/dev/null 2>&1; then
  node check-thresholds.js "reports/$OUT" "$SCENARIO"
else
  docker run --rm -v "$PWD":/w -w /w node:22-alpine node check-thresholds.js "reports/$OUT" "$SCENARIO"
fi
