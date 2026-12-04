#!/usr/bin/env bash
# Lance un scénario JMeter contre sut-api, génère le rapport HTML et vérifie les seuils.
# Usage (depuis n'importe où) : ./load-tests/jmeter/run.sh [smoke|ramp-up|spike]
set -euo pipefail
cd "$(dirname "$0")"
SCENARIO="${1:-smoke}"
[ -f "plans/$SCENARIO.jmx" ] || { echo "Scénario inconnu : $SCENARIO (smoke|ramp-up|spike)"; exit 2; }
TS="$(date +%Y%m%d-%H%M%S)"
OUT="$SCENARIO-$TS"
DC="docker compose -f docker-compose.yml"

echo ">> Démarrage de sut-api + Prometheus + Grafana"
$DC up -d --build
$DC --profile runner build jmeter

echo ">> Attente de sut-api..."
for i in $(seq 1 30); do
  curl -s -o /dev/null http://localhost:3000/metrics && break
  sleep 1
done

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
