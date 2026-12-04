# Périmètre JMeter

Mêmes scénarios, mêmes seuils et même cible (`sut-api`) que `load-tests/k6/`, pour que la comparaison soit équitable.

## Contenu

| Fichier | Rôle |
|---|---|
| `plans/smoke.jmx` | = `k6/scripts/smoke.js` : 5 VU pendant 15 s, `GET /items` + `POST /transactions`, pause de 1 s |
| `plans/ramp-up.jmx` | = `ramp-up.js` : 0 → 10 → 30 → 0 VU en 50 s, pause de 0,5 s |
| `plans/spike.jmx` | = `spike.js` : 5 → 80 → 5 VU en 45 s, `GET /items`, pause de 0,2 s |
| `docker-compose.yml` | **inclut** `../k6/docker-compose.yml` (même SUT) et ajoute un service `jmeter` |
| `Dockerfile` | JMeter 5.5 + plugin *Custom Thread Groups* (Ultimate Thread Group) |
| `user.properties` | Réglages du rapport HTML (p90/p95/p99, APDEX, granularité 1 s) |
| `check-thresholds.js` | Équivalent des `thresholds` k6 : code de sortie 1 si un seuil est dépassé |
| `run.sh` / `run.ps1` | Démarre la stack, lance le scénario, génère le rapport, vérifie les seuils |

## Lancer un scénario

Prérequis : Docker Desktop lancé, Docker Compose ≥ 2.20. Commandes à lancer depuis la racine du dépôt.

**Windows (cmd ou PowerShell)** :
```bat
powershell -ExecutionPolicy Bypass -File load-tests\jmeter\run.ps1 smoke
```

**Linux / macOS / Git Bash** :
```bash
bash load-tests/jmeter/run.sh smoke
```

Scénarios disponibles : `smoke`, `ramp-up` et `spike`.

Le rapport est généré dans `load-tests/jmeter/reports/<scenario>-<date>/index.html`.
Grafana : http://localhost:30000 (admin/admin) · Prometheus : http://localhost:9090

> ⚠️ Les stacks k6 et JMeter utilisent les mêmes noms de conteneurs et les mêmes ports. Sur une même machine, il faut arrêter l'une avant de lancer l'autre (`docker compose -f load-tests/k6/docker-compose.yml down`).

## Ouvrir les plans dans la GUI JMeter (en local)

1. Installer JMeter 5.5 ou plus récent, puis le [Plugins Manager](https://jmeter-plugins.org/install/Install/) et le plugin **Custom Thread Groups**. Ce plugin est nécessaire pour `ramp-up` et `spike` ; `smoke` n'utilise que des éléments natifs.
2. Lancer l'API : `docker compose -f load-tests/k6/docker-compose.yml up -d`.
3. Ouvrir le `.jmx`. La cible par défaut est `localhost:3000`.

La GUI sert à construire et déboguer les plans. Les mesures se font en mode non-GUI (`-n`).

## Correspondance k6 → JMeter

| k6 | JMeter |
|---|---|
| `stages` | Ultimate Thread Group (plugin) : une ligne par palier (threads, délai, montée, maintien, descente) |
| `vus` + `duration` | Thread Group natif avec planificateur |
| `check()` | Response Assertion (code HTTP) + JSON Assertion |
| `sleep()` | Flow Control Action (pause) |
| `thresholds` | Aucun équivalent natif : `check-thresholds.js` lit `statistics.json` |
| `__ENV.BASE_URL` | `-Jhost` / `-Jport` → `${__P(host)}` |
| Résumé console | Rapport HTML complet (`-e -o`) |

Point de vigilance pour comparer les chiffres : `http_req_duration` dans k6 exclut l'établissement de la connexion, alors que le temps mesuré par JMeter (*elapsed*) l'inclut. Les écarts restent faibles en keep-alive, mais il faut le savoir si le jury pose la question.
