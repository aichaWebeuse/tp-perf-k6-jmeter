# Périmètre JMeter

Mêmes scénarios, mêmes seuils et même cible (`sut-api`) que `load-tests/k6/`, pour que la comparaison soit équitable.

## Contenu

| Fichier | Rôle |
|---|---|
| `plans/smoke.jmx` | = `k6/scripts/smoke.js` : 5 VU pendant 15 s, `GET /items` + `POST /transactions`, pause de 1 s |
| `plans/ramp-up.jmx` | = `ramp-up.js` : 1 → 10 → 30 → 0 VU en 50 s, pause de 0,5 s |
| `plans/spike.jmx` | = `spike.js` : 1 → 5 → 80 → 5 → 0 VU en 45 s, `GET /items`, pause de 0,2 s |
| `docker-compose.yml` | **inclut** `../k6/docker-compose.yml` (même SUT) ; services `jmeter` (profil `runner`) et `jmeter-gui` (profil `gui`) |
| `Dockerfile` | JMeter 5.6.3 sur Java 17 (Eclipse Temurin 17.0.21) + plugin *Custom Thread Groups* ; étape `runner` (ligne de commande, base Alpine) et étape `gui` (noVNC, base Ubuntu) qui reprend le JMeter du runner |
| `docker-entrypoint.sh` | Lance JMeter sous l'identité du propriétaire du dossier monté (fichiers non-root sous Linux) |
| `gui/start-gui.sh` | Bureau virtuel (Xvfb, fluxbox, x11vnc, noVNC) puis GUI JMeter |
| `user.properties` | Connexions conservées entre itérations, percentiles p90/p95/p99 sur tous les échantillons, APDEX |
| `check-thresholds.js` | Équivalent des `thresholds` k6 : code de sortie 1 si un seuil est dépassé ; lecture SLO par endpoint |
| `run.sh` / `run.ps1` | Démarre la stack, lance le scénario, génère le rapport, vérifie les seuils |
| `compare/compare.js` | Compare k6 et JMeter sur une même machine (répétitions, médianes, CPU) |

## Lancer un scénario

Prérequis : Docker (Desktop sous Windows) démarré, Docker Compose ≥ 2.20 (vérifié par les scripts). `node` est facultatif : sans lui, les seuils sont vérifiés dans une image `node:22-alpine`. Commandes à lancer depuis la racine du dépôt.

**Windows (cmd ou PowerShell)** :
```bat
powershell -ExecutionPolicy Bypass -File load-tests\jmeter\run.ps1 smoke
```

**Linux / macOS / Git Bash** :
```bash
./load-tests/jmeter/run.sh smoke        # ou : bash load-tests/jmeter/run.sh smoke
```

Scénarios disponibles : `smoke`, `ramp-up` et `spike`.

Le rapport est généré dans `load-tests/jmeter/reports/<scenario>-<date>/index.html`, les résultats bruts dans `results/` (`.jtl` = un échantillon par ligne, `.log` = journal JMeter).
Au démarrage, JMeter 5.6.3 affiche des lignes `WARN StatusConsoleListener The use of package scanning to locate plugins is deprecated…` : elles viennent de son propre fichier de journalisation (`bin/log4j2.xml`) et sont sans conséquence.
Grafana : http://localhost:30000 (admin/admin) · Prometheus : http://localhost:9090

Sous Linux, les fichiers de `results/` et `reports/` appartiennent à l'utilisateur qui lance le script, pas à root : le conteneur prend l'identité du propriétaire du dossier monté (`docker-entrypoint.sh`). Ils se suppriment donc sans `sudo`.

> ⚠️ Les stacks k6 et JMeter utilisent les mêmes noms de conteneurs et les mêmes ports. Sur une même machine, il faut arrêter l'une avant de lancer l'autre (`docker compose -f load-tests/k6/docker-compose.yml down`).

## Concevoir et déboguer : la GUI JMeter dans le navigateur

```bash
docker compose -f load-tests/jmeter/docker-compose.yml --profile gui up --build jmeter-gui
```

Puis ouvrir http://localhost:6080/vnc.html?autoconnect=true&resize=scale. Le plan `smoke` est ouvert. Pour un autre plan :

- PowerShell : `$env:PLAN="spike"; docker compose -f load-tests/jmeter/docker-compose.yml --profile gui up --build jmeter-gui`
- bash : `PLAN=spike docker compose -f load-tests/jmeter/docker-compose.yml --profile gui up --build jmeter-gui`

La GUI utilise **le même JMeter et le même plugin** que la ligne de commande (copiés depuis l'étape `runner`), la même version de Java et les mêmes propriétés (`-q user.properties`) ; elle vise `sut-api`. Seule la base change : Temurin pour Alpine est livré sans bibliothèque d'affichage (`libawt_xawt.so`), la GUI tourne donc sur Temurin pour Ubuntu. Fermer JMeter arrête le conteneur. Le port 6080 n'est publié que sur `127.0.0.1` (le VNC n'a pas de mot de passe).

À savoir :
- **La GUI sert à concevoir et vérifier, pas à mesurer.** Les écouteurs qui affichent les résultats en direct consomment du CPU sur la machine de charge. Les mesures se font en ligne de commande (`-n`), avec `run.sh` / `run.ps1`.
- **Lancer un test depuis la GUI réécrit le `.jmx`** (enregistrement automatique avant exécution, `save_automatically_before_run`). Le contenu ne change pas, mais JMeter le réécrit dans son format : relire `git diff` avant de committer.

Alternative sans Docker : installer Java 17 ou plus et JMeter 5.6.3, le [Plugins Manager](https://jmeter-plugins.org/install/Install/) et le plugin **Custom Thread Groups**, lancer l'API (`docker compose -f load-tests/k6/docker-compose.yml up -d`), puis `jmeter -q user.properties -t plans/spike.jmx` depuis ce dossier (cible par défaut : `localhost:3000`). Sans `-q user.properties`, ramp-up et spike rouvrent une connexion TCP à chaque itération (voir ci-dessous).

## Correspondance k6 → JMeter

| k6 | JMeter |
|---|---|
| `stages` | Ultimate Thread Group (plugin) : des lignes additives (threads, délai initial, montée, maintien, descente, en secondes) |
| `startVUs` (1 par défaut) | Une ligne d'un thread présente de bout en bout |
| `vus` + `duration` | Thread Group natif avec planificateur |
| `check()` sur le code HTTP | Response Assertion sur le code HTTP (la JSON Assertion est présente mais désactivée : k6 ne teste pas le corps) |
| `sleep()` | Flow Control Action (pause) |
| `headers` passés à `http.post()` | HTTP Header Manager placé **sous** le sampler POST |
| VU qui garde sa connexion keep-alive | `httpclient.reset_state_on_thread_group_iteration=false` (`user.properties`) |
| `thresholds` | Aucun équivalent natif : `check-thresholds.js` lit `statistics.json` |
| `__ENV.BASE_URL` | `-Jhost` / `-Jport` → `${__P(host)}` |
| Résumé console | Rapport HTML complet (`-e -o`) |

Paliers de l'Ultimate Thread Group (en secondes ; les lignes s'additionnent). Dans une ligne de N threads, le j-ème démarre à *délai + j × montée / N* et s'arrête à *délai + montée + maintien + j × descente / N* (mesuré dans le journal JMeter) : une ligne part donc de **0** thread, alors que k6 démarre avec **1 VU** (`startVUs`). D'où la ligne 1, qui joue le rôle de ce VU de départ.

| Plan | Ligne | Threads | Délai | Montée | Maintien | Descente | Effet |
|---|---|---|---|---|---|---|---|
| ramp-up | 1 | 1 | 0 | 0 | 50 | 0 | le VU de départ de k6, présent de 0 à 50 s |
| ramp-up | 2 | 9 | 0 | 15 | 30 | 5 | +9 de 0 à 15 s (1 → 10), arrêtés de 45 à 50 s |
| ramp-up | 3 | 20 | 15 | 20 | 0 | 10 | +20 de 15 à 35 s (10 → 30), arrêtés de 35 à 45 s |
| spike | 1 | 1 | 0 | 0 | 45 | 0 | le VU de départ de k6, présent de 0 à 45 s |
| spike | 2 | 4 | 0 | 10 | 25 | 8 | +4 de 0 à 10 s (1 → 5), arrêtés à 37, 39, 41 et 43 s |
| spike | 3 | 75 | 10 | 5 | 15 | 5 | +75 de 10 à 15 s (5 → 80), maintenus jusqu'à 30 s, arrêtés de 30 à 35 s |

Pendant les descentes, les lignes se relaient pour retirer les VU au rythme de k6 : 2 VU/s de 35 à 50 s pour ramp-up (ligne 3, puis ligne 2), un VU toutes les 2 s de 35 à 45 s pour spike.

## Fidélité aux scripts k6 : ce qui a été vérifié

| Point | Constat |
|---|---|
| Requêtes, corps JSON, pauses, seuils | Identiques (corps de 32 octets vérifié sur la requête envoyée) |
| Paliers | Corrigé : l'Ultimate Thread Group partait de 0 thread et lançait le 1er après un intervalle (+1,5 s pour ramp-up, +2 s pour spike), là où k6 a 1 VU dès t = 0. Vérifié sur le journal JMeter, thread par thread : le nombre de VU diffère de celui de k6 pendant 0,4 s sur 45 pour spike (avant : 5,2 s) et 1,8 s sur 50 pour ramp-up (avant : 13,2 s), jamais de plus de 1 VU. Le reste du ramp-up vient des paliers en secondes entières : la descente exacte de k6 demanderait 4,5 s sur une ligne |
| Connexions TCP | Corrigé : l'Ultimate Thread Group ignore « Same user on each iteration » et rouvrait une connexion à chaque itération (spike, campagne du 8 décembre : 5 314 connexions au lieu d'environ 80, p95 2 à 7 fois plus élevé selon la répétition) |
| En-tête `Content-Type` | Corrigé : il partait aussi avec `GET /items` |
| Assertion JSON | Désactivée : plus stricte que le `check` k6, et comptée comme erreur |
| Percentiles du rapport | Corrigé : fenêtre des 20 000 derniers échantillons par défaut, désormais tous |
| Définition du temps | **Écart inhérent** : le temps JMeter (*elapsed*) inclut l'établissement de la connexion, `http_req_duration` de k6 l'exclut. Le seuil JMeter est donc un peu plus strict |
| Taux d'erreur | **Écart inhérent** : JMeter compte les assertions en échec, `http_req_failed` de k6 ne compte pas les `check` ratés. Plus strict aussi |
| Démarrage à froid | **Écart inhérent** : les premières requêtes de chaque thread paient le démarrage de la JVM et la 1re résolution DNS (jusqu'à 280 ms en JMeter 5.5, 134 ms en 5.6.3, et pas à chaque passage). Sur le smoke (140 requêtes), ces 5 à 10 requêtes suffisent à fixer le p95 ; sans elles (« p95 au pic » de `compare.js`), il passe de 71,1 à 65 ms (k6 : 62 ms) |

## Comparer k6 et JMeter sur une même machine

Les mesures prises sur deux machines différentes ne se comparent pas. `compare/compare.js` exécute les deux outils sur la même machine, dans les mêmes conditions :

```bash
node load-tests/jmeter/compare/compare.js                                  # 3 répétitions, 3 scénarios
node load-tests/jmeter/compare/compare.js --runs 5 --scenarios spike
node load-tests/jmeter/compare/compare.js --scenarios spike --variantes k6,k6-hote
node load-tests/jmeter/compare/compare.js --scenarios spike --variantes k6,k6-charge-cpu,jmeter
node load-tests/jmeter/compare/compare.js --reanalyser load-tests/jmeter/results/compare-<date>
```

Méthode :
1. **Même chemin réseau** : k6 tourne aussi en conteneur (`grafana/k6`), sur le réseau Docker de JMeter, et vise `http://sut-api:3000`. Les scripts k6 sont montés en lecture seule, sans modification. La variante `k6-hote` passe par le port publié sur l'hôte (`host.docker.internal:3000`) pour mesurer ce que coûte ce détour.
2. **Échauffement non mesuré** de l'API.
3. **Répétitions** (3 par défaut), ordre des outils alterné ; chaque valeur est une médiane [min-max].
4. **Mêmes définitions** calculées sur les données brutes (`.jtl`, CSV k6 horodaté à la milliseconde), avec le même calcul de percentile pour les deux outils :
   - temps de réponse **hors établissement de connexion**, la définition de `http_req_duration` (côté JMeter : `elapsed - Connect`) ; « avec connexion » donne la définition JMeter ;
   - **débit** = requêtes / durée nominale du scénario (15, 50 et 45 s), la même pour les deux outils ;
   - **p95 au pic** : p95 de la seule fenêtre de charge maximale (smoke 2-14 s, ramp-up 30-40 s, spike 16-30 s après la 1re requête). Il écarte le démarrage à froid et compare les outils là où la machine est la plus chargée ;
   - nombre de **connexions TCP** ouvertes.
5. **CPU** : `docker stats` en continu, moyenne et maximum dans la fenêtre du pic (100 % = 1 vCPU ; l'API est limitée à 1 vCPU). Les échantillons sont conservés (`<id>.cpu.json`).
6. Variante `jmeter-reconnexion` : rejoue l'ancien comportement (connexion neuve à chaque itération) pour chiffrer le correctif.
7. Variante `k6-charge-cpu` : k6 pendant qu'un conteneur de boucles actives consomme 1 vCPU (`--charge-cpu 2` pour 2), soit à peu près ce que consomme JMeter au pic. Si le p95 de k6 rejoint alors celui de JMeter, l'écart vient de la contention CPU sur la machine, pas de la façon dont JMeter mesure.

Lecture : les scénarios sont en **boucle fermée** (chaque VU attend la réponse, puis fait sa pause). Le débit n'est donc pas une donnée indépendante : débit ≈ VU moyens / (temps de réponse + pause). Un outil qui mesure des temps plus longs fait mécaniquement moins d'itérations ; un écart de débit sans écart de temps de réponse signalerait au contraire un problème de paliers ou de pauses.

Résultats dans `results/compare-<date>/` : `tableau.md` (le tableau à reporter), `mesures.json`, données brutes des deux outils. `--reanalyser` recalcule le tableau depuis ces données brutes, sans relancer les tests.

### Résultats obtenus (8 décembre 2026, JMeter 5.6.3)

Windows 10, 8 CPU logiques, Docker Desktop (VM de 4 vCPU), k6 2.4.0, JMeter 5.6.3 sur Java 17. Trois répétitions, médianes [min-max] ; temps hors établissement de connexion. Valables pour cette machine : à refaire sur toute autre. Données : `results/compare-2026-12-08-05-16-12/`.

| Scénario | Mesure | k6 | JMeter |
|---|---|---|---|
| smoke | requêtes / p95 / p95 au pic | 140 / 62,5 / 62,0 ms | 140 / 71,1 [65,0-103,6] / 65,0 ms |
| ramp-up | requêtes / p95 | 2 440 / 62,2 ms | 2 435 / 63,0 ms |
| spike | requêtes / p95 / p95 au pic / max | 7 734 / 21,0 [19,2-28,1] / 21,6 / 116 ms | 7 724 / 22,0 [22-31] / 23,0 / 124 ms |
| spike | CPU du générateur au pic, moyen / max | 47 % / 81 % | 108 % / 247 % |
| spike, `jmeter-reconnexion` | p95 / connexions TCP / CPU | | 140 ms [42-156] / 5 314 / 178 % |

Ce qu'on en tire :
- **ramp-up** : environ 1 ms d'écart à chaque répétition.
- **smoke** : l'écart de p95 vient du démarrage à froid de la JVM (premières requêtes jusqu'à 134 ms au passage 2, rien au passage 3) ; au pic, il tombe à 3 ms.
- **spike** : à chaque répétition, JMeter mesure 1 à 3 ms de plus que k6 et consomme 1,8 à 3,0 fois plus de CPU (2,3 en médiane). Les deux outils ont des secousses de 1 à 2 s, à l'arrivée des VU ou sur le plateau, qui changent de place d'un passage à l'autre : elles viennent de l'environnement, pas de l'outil.
- **Ancien comportement** (`jmeter-reconnexion`) : p95 de 140, 156 et 42 ms selon la répétition, contre 31, 22 et 22 ms avec le correctif, pour 5 284 à 5 605 connexions.

Mesures du 4 décembre, encore en JMeter 5.5 sur Java 8 (même protocole) : spike 18,5 contre 21,0 ms, CPU 37 contre 101 % ; reconnexion 47 ms et 4 551 connexions.
- **Contention CPU** (`k6-charge-cpu`, 4 décembre) : k6 avec 1 vCPU occupé à côté passe de 18,0 à 25,8 ms de p95 (29,9 au pic), au niveau de JMeter (24,0). La contention CPU suffit à expliquer un écart de cet ordre : le générateur et l'API se partagent la même VM.
- **Chemin réseau** (`k6-hote`, 4 décembre) : le même k6, passé par le port publié sur l'hôte, monte à 34,5 ms de p95 au lieu de 18,8. Sur Docker Desktop, le chemin réseau pèse plus que le choix de l'outil : des mesures prises avec deux chemins différents ne se comparent pas.
