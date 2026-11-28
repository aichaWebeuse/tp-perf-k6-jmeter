
# Tests de charge et de performance : JMeter vs k6 (`sut-api`)

Environnement d'évaluation de la fiabilité, de la latence, du débit et de la résilience d'une API Node.js (`sut-api`) sous différents profils de charge, observé via Prometheus (scrape toutes les 2 s) et Grafana.

## Prérequis
- Docker et Docker Compose
- Grafana k6 installé localement (ou exécuté via Docker / CI)

## Démarrage depuis zéro

1. Lancer la pile applicative et d'observabilité :
   ```bash
   docker compose up -d


2. Vérifier que Prometheus collecte bien `sut-api` en état `UP` :
```bash
curl -s http://localhost:9090/api/v1/targets

```


3. Ouvrir Grafana sur `http://localhost:3000` (source de données Prometheus connectée) et visualiser :
* Débit : `rate(api_http_requests_total[15s])`
* Latence moyenne : `api_http_duration_avg_ms`


4. Exécuter les scénarios k6 :
```bash
k6 run -e BASE_URL=http://localhost:3000 load-tests/k6/scripts/ramp-up.js
k6 run -e BASE_URL=http://localhost:3000 load-tests/k6/scripts/spike.js

```


