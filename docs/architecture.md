# Architecture de l'environnement de test de performance

## Composants
- **sut-api (`:3000`)** : API Node.js exposant `GET /items`, `POST /transactions` et `GET /metrics`.
- **Prometheus (`:9090`)** : collecte les métriques applicatives toutes les 2 secondes (`scrape_interval: 2s`), incluant `api_http_requests_total` (compteur) et `api_http_duration_avg_ms` (jauge).
- **Grafana (`:3000` ou port configuré)** : visualise en temps réel le débit (`rate(api_http_requests_total[15s])`) et la latence moyenne.
- **k6 / JMeter** : générateurs de charge exécutant les profils `smoke`, `ramp-up` et `spike` avec vérification des seuils (`thresholds`).

## Flux d'exécution
1. Le générateur de charge (k6 ou JMeter) envoie des requêtes vers `sut-api`.
2. `sut-api` met à jour ses compteurs et mesures de latence.
3. Prometheus scrape `/metrics` toutes les 2 secondes.
4. Grafana interroge Prometheus pour afficher l'évolution du système pendant et après la charge.