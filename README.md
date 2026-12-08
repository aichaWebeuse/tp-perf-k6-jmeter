# Tests de charge et de performance : JMeter vs k6 sur une API critique

[![CI/CD sut-api](https://github.com/aichaWebeuse/tp-perf-k6-jmeter/actions/workflows/ci-cd.yml/badge.svg)](https://github.com/aichaWebeuse/tp-perf-k6-jmeter/actions/workflows/ci-cd.yml)
[![tests de charge k6](https://github.com/aichaWebeuse/tp-perf-k6-jmeter/actions/workflows/perf-k6.yml/badge.svg)](https://github.com/aichaWebeuse/tp-perf-k6-jmeter/actions/workflows/perf-k6.yml)
[![tests de charge JMeter](https://github.com/aichaWebeuse/tp-perf-k6-jmeter/actions/workflows/perf-jmeter.yml/badge.svg)](https://github.com/aichaWebeuse/tp-perf-k6-jmeter/actions/workflows/perf-jmeter.yml)
[![Analyse de sécurité](https://github.com/aichaWebeuse/tp-perf-k6-jmeter/actions/workflows/securite.yml/badge.svg)](https://github.com/aichaWebeuse/tp-perf-k6-jmeter/actions/workflows/securite.yml)

Environnement d'évaluation de la fiabilité, de la latence, du débit et de la résilience d'une API Node.js (`sut-api`) sous différents profils de charge. Les mêmes scénarios sont écrits avec **k6** et avec **Apache JMeter**, exécutés contre la même API, et observés avec **Prometheus** et **Grafana**.

## Sommaire
1. [Prérequis](#1-prérequis)
2. [Démarrage depuis zéro](#2-démarrage-depuis-zéro)
3. [Lancer les tests k6](#3-lancer-les-tests-k6)
4. [Lancer les tests JMeter](#4-lancer-les-tests-jmeter)
5. [Observabilité (Grafana)](#5-observabilité-grafana)
6. [Tests automatisés de l'API](#6-tests-automatisés-de-lapi)
7. [CI/CD](#7-cicd)
8. [Organisation du dépôt](#8-organisation-du-dépôt)
9. [Documentation](#9-documentation)
10. [Dépannage](#10-dépannage)

## 1. Prérequis

| Outil | Version | Usage |
|---|---|---|
| Git | toute version récente | cloner le dépôt |
| Docker Desktop (ou Docker Engine) | Docker Compose **≥ 2.20** | API, Prometheus, Grafana, JMeter |
| k6 | ≥ 0.50 | tests k6 (ou via Docker, voir §3) |
| Node.js | ≥ 20 (facultatif) | tests automatisés de l'API, comparaison k6 / JMeter (§4) |

Vérifier : `docker compose version` doit afficher `v2.20` ou plus.

Installer k6 : Windows `winget install k6 --source winget` · macOS `brew install k6` · Linux : voir [la documentation k6](https://grafana.com/docs/k6/latest/set-up/install-k6/).

JMeter n'a **pas besoin d'être installé** : il tourne dans un conteneur, interface graphique comprise (affichée dans le navigateur, voir §4).

## 2. Démarrage depuis zéro

Toutes les commandes se lancent **depuis la racine du dépôt**.

```bash
git clone https://github.com/aichaWebeuse/tp-perf-k6-jmeter.git
cd tp-perf-k6-jmeter

# Démarre sut-api + Prometheus + Grafana
docker compose -f load-tests/jmeter/docker-compose.yml up -d --build
```

Pourquoi le fichier de `load-tests/jmeter/` : il **inclut** celui de `load-tests/k6/`, donc une seule stack sert aux deux outils. Le service JMeter, lui, ne démarre pas avec `up` : les scripts du §4 le lancent à la demande. Démarrer avec `load-tests/k6/docker-compose.yml` créerait un second projet Docker portant les mêmes noms de conteneurs, et les scripts JMeter échoueraient ensuite (voir §10).

Vérifications :

```bash
curl -i http://localhost:3000/items          # HTTP/1.1 200 OK
curl -s http://localhost:3000/metrics        # métriques Prometheus
```

Sous Windows PowerShell, taper `curl.exe` au lieu de `curl` : dans PowerShell 5.1, `curl` est un alias d'`Invoke-WebRequest`, et `curl -i …` y reste bloqué sur une invite `Uri:`.

| Service | URL | Identifiants |
|---|---|---|
| sut-api | http://localhost:3000 | – |
| Prometheus | http://localhost:9090 (menu *Status › Targets* : `sut-api` doit être **UP**) | – |
| Grafana | http://localhost:**30000** | `admin` / `admin` |

Arrêter la stack : `docker compose -f load-tests/jmeter/docker-compose.yml down`

## 3. Lancer les tests k6

```bash
k6 run -e BASE_URL=http://localhost:3000 load-tests/k6/scripts/smoke.js
k6 run -e BASE_URL=http://localhost:3000 load-tests/k6/scripts/ramp-up.js
k6 run -e BASE_URL=http://localhost:3000 load-tests/k6/scripts/spike.js
```

Sans installer k6, avec l'image Docker, branchée sur le réseau de la stack (`jmeter_default`, créé au §2) :

```bash
# Ubuntu / macOS
docker run --rm -i --network jmeter_default -e BASE_URL=http://sut-api:3000 grafana/k6 run - < load-tests/k6/scripts/smoke.js
```

```powershell
# Windows PowerShell (l'opérateur < n'y existe pas)
Get-Content load-tests/k6/scripts/smoke.js | docker run --rm -i --network jmeter_default -e BASE_URL=http://sut-api:3000 grafana/k6 run -
```

k6 suit alors le même chemin réseau que JMeter. Éviter `host.docker.internal:3000` : ce détour par le port publié de l'hôte fait passer le p95 du spike de 18,8 à 34,5 ms sur Docker Desktop (voir [`load-tests/jmeter/README.md`](load-tests/jmeter/README.md#résultats-obtenus-4-décembre-2026)), et cette adresse n'existe pas par défaut sous Linux.

Le résumé s'affiche dans la console ; k6 renvoie un code de sortie non nul si un seuil (`thresholds`) est dépassé.

## 4. Lancer les tests JMeter

Le script démarre la stack si besoin, construit l'image JMeter (avec le plugin *Custom Thread Groups*), exécute le scénario en mode non-GUI, génère le rapport HTML et vérifie les seuils.

```bat
:: Windows (cmd ou PowerShell)
powershell -ExecutionPolicy Bypass -File load-tests\jmeter\run.ps1 smoke
```

```bash
# Linux / macOS / Git Bash
bash load-tests/jmeter/run.sh smoke
```

Scénarios : `smoke`, `ramp-up` et `spike`. Rapport : `load-tests/jmeter/reports/<scenario>-<date>/index.html` (sous Windows, `run.ps1` l'ouvre dans le navigateur à la fin).
Détails : [`load-tests/jmeter/README.md`](load-tests/jmeter/README.md).

Interface graphique (pour concevoir et déboguer les plans, pas pour mesurer) :

```bash
docker compose -f load-tests/jmeter/docker-compose.yml --profile gui up --build jmeter-gui
```

Puis ouvrir http://localhost:6080/vnc.html?autoconnect=true&resize=scale (plan `smoke` ouvert ; autre plan : [`load-tests/jmeter/README.md`](load-tests/jmeter/README.md#concevoir-et-déboguer--la-gui-jmeter-dans-le-navigateur)).

Comparer les deux outils sur la même machine (Node.js requis) : `node load-tests/jmeter/compare/compare.js`. Méthode et résultats : [`load-tests/jmeter/README.md`](load-tests/jmeter/README.md#comparer-k6-et-jmeter-sur-une-même-machine).

### Scénarios (identiques dans les deux outils)

| Scénario | Charge | Requêtes | Seuils |
|---|---|---|---|
| smoke | 5 VUs pendant 15 s, pause 1 s | `GET /items` + `POST /transactions` | erreurs < 1 %, p95 < 300 ms |
| ramp-up | 1 → 10 → 30 → 0 VUs en 50 s, pause 0,5 s | `GET /items` + `POST /transactions` | erreurs < 2 %, p95 < 500 ms |
| spike | 1 → 5 → 80 → 5 → 0 VUs en 45 s, pause 0,2 s | `GET /items` | erreurs < 5 %, p95 < 800 ms |

k6 démarre ses paliers à 1 VU, pas à 0 ; les plans JMeter reproduisent ce départ.

## 5. Observabilité (Grafana)

Rien à configurer : au démarrage, Grafana charge automatiquement la source de données Prometheus et le tableau de bord **TP Perf › sut-api - Tests de charge** (fichiers dans `observability/grafana/`).

| Panneau | Requête PromQL | À savoir |
|---|---|---|
| Débit (req/s) | `rate(api_http_requests_total[$__rate_interval])` | Fenêtre glissante : les pics très courts sont lissés |
| Latence moyenne sur 15 s | `(api_http_duration_avg_ms * api_http_requests_total - api_http_duration_avg_ms offset 15s * api_http_requests_total offset 15s) / ((api_http_requests_total - api_http_requests_total offset 15s) > api_http_requests_total / 100)` | Latence moyenne **de la fenêtre en cours**, reconstruite par le calcul : somme des durées (moyenne cumulée × nombre de requêtes) maintenant moins il y a 15 s, divisée par les requêtes de la fenêtre. Les deux termes sont lus au même instant de collecte. Point masqué si la fenêtre compte moins de 1 % des requêtes cumulées : la moyenne exportée est arrondie au centième |
| Latence moyenne cumulée | `api_http_duration_avg_ms` | Moyenne **depuis le démarrage** : elle peut baisser pendant un pic. À ne pas utiliser seule |

Astuce : laisser Grafana ouvert (rafraîchissement 5 s) pendant l'exécution d'un scénario.

## 6. Tests automatisés de l'API

```bash
cd api
npm test        # node --test : routes, codes HTTP, format JSON, métriques
```

Aucune dépendance à installer (test runner intégré à Node.js).

## 7. CI/CD

| Workflow | Déclenchement | Rôle |
|---|---|---|
| [`ci-cd.yml`](.github/workflows/ci-cd.yml) | push / PR sur `main` | Tests de l'API, validation du contrat OpenAPI, puis **publication de l'image** `sut-api` sur GitHub Container Registry (push sur `main` uniquement) |
| [`perf-k6.yml`](.github/workflows/perf-k6.yml) | push / PR sur `main` | Scénarios k6 ramp-up et spike ; échec si un seuil est dépassé |
| [`perf-jmeter.yml`](.github/workflows/perf-jmeter.yml) | push / PR touchant JMeter ou l'API | Scénarios JMeter smoke, ramp-up et spike ; rapports HTML en artifact |
| [`securite.yml`](.github/workflows/securite.yml) | push / PR sur `main` | Scan Trivy (image + configuration) et scan OWASP ZAP de l'API |

## 8. Organisation du dépôt

```
tp-perf-k6-jmeter/
├── .github/workflows/       # CI/CD : ci-cd, perf-k6, perf-jmeter, securite
├── api/                     # sut-api : src/server.js, test/, Dockerfile, package.json
├── docs/
│   ├── architecture.md      # schémas d'architecture (Mermaid) et choix techniques
│   ├── backlog.md           # backlog et User Stories
│   ├── openapi.yaml         # contrat OpenAPI 3.0
│   └── securite.md          # rapport de sécurité
├── load-tests/
│   ├── k6/                  # docker-compose.yml (stack commune) + scripts/*.js
│   └── jmeter/              # docker-compose.yml (inclut celui de k6) + plans/*.jmx + scripts
└── observability/
    ├── prometheus/          # prometheus.yml (scrape toutes les 2 s)
    └── grafana/             # datasource + dashboard provisionnés
```

## 9. Documentation
- [Architecture](docs/architecture.md)
- [Contrat OpenAPI](docs/openapi.yaml) (lisible avec [Swagger Editor](https://editor.swagger.io))
- [Backlog et User Stories](docs/backlog.md)
- [Rapport de sécurité](docs/securite.md)
- [Périmètre JMeter](load-tests/jmeter/README.md)

## 10. Dépannage

| Problème | Solution |
|---|---|
| `port is already allocated` (3000, 9090 ou 30000) | Un autre service utilise le port. Arrêter l'autre stack : `docker compose -f load-tests/k6/docker-compose.yml down` (ou `load-tests/jmeter/...`). |
| `Conflict. The container name "/sut-api" is already in use` | La stack a été démarrée avec `load-tests/k6/docker-compose.yml` : c'est un autre projet Docker, avec les mêmes noms de conteneurs. L'arrêter avec ce même fichier (`docker compose -f load-tests/k6/docker-compose.yml down`), puis redémarrer comme au §2. En dernier recours : `docker rm -f sut-api observability-prometheus observability-grafana`. |
| `include` non reconnu dans le compose JMeter | Mettre à jour Docker Desktop (Compose ≥ 2.20). |
| Grafana n'affiche aucune donnée | Vérifier http://localhost:9090/targets (`sut-api` UP) et que la plage de temps couvre le test. |
| `'.' n'est pas reconnu…` sous Windows | Utiliser `run.ps1` (voir §4), pas `./run.sh`. |
| `L'opérateur « < » est réservé à une utilisation future` (PowerShell) | Utiliser la variante `Get-Content … \| docker run …` du §3. |
| `curl` bloqué sur une invite `Uri:` (PowerShell) | Taper `curl.exe` (voir §2). |
