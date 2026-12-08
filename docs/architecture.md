# Architecture de l'environnement de test de performance

k6 et JMeter testent **la même API**, avec les mêmes limites et la même observabilité : `sut-api`, Prometheus et
Grafana sont décrits une seule fois, dans `load-tests/k6/docker-compose.yml`, que la pile JMeter inclut au lieu de
le recopier. Seul le générateur de charge change d'un test à l'autre.

Les schémas s'affichent directement sur GitHub. Dans VS Code, l'aperçu Markdown demande l'extension
« Markdown Preview Mermaid Support ».

## 1. Vue d'ensemble

```mermaid
flowchart LR
    subgraph HOTE["🖥️ Machine du testeur : Ubuntu ou Windows"]
        K6H["⚡ k6 installé sur la machine<br/>load-tests/k6/scripts/*.js"]
        NAV(["👤 Navigateur du testeur"])

        subgraph DOCKER["🐳 Docker Compose · réseau interne jmeter_default"]
            subgraph GEN["Générateurs en conteneur · un seul à la fois"]
                GUI["🖱️ jmeter-gui · noVNC<br/>interface graphique : concevoir"]
                JM["☕ jmeter<br/>tp-perf/jmeter:5.6.3<br/>ligne de commande : mesurer"]
                K6C["⚡ grafana/k6<br/>lancé par compare.js"]
            end
            API["🟢 sut-api · Node.js 22<br/>limité à 1 vCPU et 512 Mo<br/>GET /items → 15 ms<br/>POST /transactions → 60 ms<br/>GET /metrics"]
            PROM["📈 Prometheus v2.53<br/>relit /metrics toutes les 2 s"]
            GRAF["📊 Grafana 11<br/>débit et latence moyenne"]
        end

        DISK[("📁 load-tests/jmeter/<br/>plans · reports · results")]
    end

    GUI -.->|"localhost:6080"| NAV
    K6H -->|"localhost:3000<br/>port publié"| API
    JM -->|"sut-api:3000"| API
    K6C -->|"sut-api:3000"| API
    API -->|"métriques"| PROM
    PROM -->|"PromQL"| GRAF
    GRAF -->|"localhost:30000"| NAV
    JM <-.->|"volume monté"| DISK
    GUI <-.->|"volume monté"| DISK

    classDef gen fill:#dbeafe,stroke:#2563eb,color:#0b1f44
    classDef sut fill:#dcfce7,stroke:#16a34a,stroke-width:3px,color:#052e16
    classDef obs fill:#fef3c7,stroke:#d97706,color:#3b2203
    classDef ext fill:#f3f4f6,stroke:#6b7280,color:#111827
    class K6H,JM,K6C,GUI gen
    class API sut
    class PROM,GRAF obs
    class DISK,NAV ext
    style HOTE fill:transparent,stroke:#6b7280,stroke-width:2px
    style DOCKER fill:transparent,stroke:#0284c7,stroke-width:2px,stroke-dasharray:6 4
    style GEN fill:transparent,stroke:#2563eb
```

- **En bleu, les générateurs de charge.** k6 peut tourner sur la machine ou en conteneur ; JMeter tourne toujours
  en conteneur (JMeter 5.6.3 sur Java 17), avec deux images construites par le même Dockerfile et contenant le même
  JMeter : `jmeter` pour mesurer, `jmeter-gui` pour concevoir les plans dans le navigateur. On ne mesure jamais
  depuis l'interface graphique : son affichage consommerait du CPU sur la machine qui génère la charge.
- **En vert, l'API testée.** Ses latences sont fixes et son conteneur est limité à 1 vCPU et 512 Mo : si deux outils
  mesurent des temps différents, l'écart vient de l'outil ou de la machine, pas de l'API.
- **En orange, l'observabilité.** Prometheus va lui-même chercher les métriques sur `/metrics` (les flèches suivent
  le trajet des données) ; Grafana les interroge et les affiche.

## 2. Une seule pile pour deux outils

```mermaid
flowchart LR
    subgraph JC["📄 load-tests/jmeter/docker-compose.yml"]
        J1["☕ jmeter<br/>profil runner"]
        J2["🖱️ jmeter-gui<br/>profil gui · 127.0.0.1:6080"]
    end

    subgraph KC["📄 load-tests/k6/docker-compose.yml : la pile commune"]
        S1["🟢 api<br/>conteneur sut-api · :3000"]
        S2["📈 prometheus<br/>:9090"]
        S3["📊 grafana<br/>:30000"]
    end

    JC ==>|"include:<br/>réutilise sans recopier"| KC

    classDef gen fill:#dbeafe,stroke:#2563eb,color:#0b1f44
    classDef sut fill:#dcfce7,stroke:#16a34a,color:#052e16
    classDef obs fill:#fef3c7,stroke:#d97706,color:#3b2203
    class J1,J2 gen
    class S1 sut
    class S2,S3 obs
    style JC fill:transparent,stroke:#2563eb,stroke-width:2px
    style KC fill:transparent,stroke:#16a34a,stroke-width:2px
```

`docker compose -f load-tests/jmeter/docker-compose.yml up -d --build` démarre les trois services communs. Les deux
services JMeter appartiennent à des **profils** : ils ne démarrent pas avec `up`, on les lance à la demande
(`run.ps1` et `run.sh` pour le premier, `--profile gui` pour le second). La directive `include:` demande Docker
Compose 2.20 ou plus.

Une seule pile doit tourner à la fois : les deux fichiers donnent les mêmes noms aux conteneurs, et démarrer l'un
pendant que l'autre tourne provoque une erreur `Conflict`.

## 3. Déroulement d'un test JMeter

```mermaid
sequenceDiagram
    autonumber
    actor T as 👤 Testeur
    participant R as run.ps1 ou run.sh
    participant D as 🐳 Docker Compose
    participant J as ☕ JMeter
    participant A as 🟢 sut-api
    participant P as 📈 Prometheus
    participant C as check-thresholds.js

    T->>R: run.ps1 spike
    R->>D: up -d --build
    D-->>R: sut-api, Prometheus et Grafana démarrés
    loop jusqu'à 30 essais
        R->>A: GET /metrics depuis le réseau Docker
    end
    R->>J: jmeter -n -t plans/spike.jmx
    par charge générée
        loop chaque thread, jusqu'à 80 en parallèle
            J->>A: GET /items
            A-->>J: 200 après 15 ms
            Note over J: pause de 0,2 s
        end
    and observation
        loop toutes les 2 s
            P->>A: GET /metrics
            A-->>P: compteur et latence moyenne
        end
    end
    J-->>R: résultats .jtl et rapport HTML
    R->>C: lire statistics.json du rapport
    C-->>T: verdict : code 0 si les seuils sont respectés, 1 sinon
```

Avec k6, les étapes 1 à 4 restent identiques (ou se font à la main) ; l'exécution et le verdict tiennent en une
commande, `k6 run`, comme le montre le schéma suivant.

## 4. De la charge au verdict : k6 et JMeter

```mermaid
flowchart LR
    subgraph K["⚡ k6 : tout est natif"]
        direction LR
        k1["📝 spike.js<br/>stages · check · thresholds"] --> k2["k6 run"] --> k3["résumé<br/>dans la console"]
    end

    subgraph J["☕ JMeter : un plugin et deux scripts en plus"]
        direction LR
        j1["📝 spike.jmx<br/>Ultimate Thread Group"] --> j2["jmeter -n<br/>lancé par run.ps1 / run.sh"] --> j3["📄 résultats .jtl<br/>+ rapport HTML"] --> j4["check-thresholds.js<br/>lit statistics.json"]
    end

    k3 --> V{"seuils<br/>respectés ?"}
    j4 --> V
    V -->|"oui : code 0"| OK(["✅ test réussi"])
    V -->|"non : code ≠ 0"| KO(["❌ test en échec<br/>la CI s'arrête"])

    classDef gen fill:#dbeafe,stroke:#2563eb,color:#0b1f44
    classDef ok fill:#dcfce7,stroke:#16a34a,color:#052e16
    classDef ko fill:#fee2e2,stroke:#dc2626,color:#450a0a
    classDef ext fill:#f3f4f6,stroke:#6b7280,color:#111827
    class k1,k2,k3,j1,j2,j3,j4 gen
    class V ext
    class OK ok
    class KO ko
    style K fill:transparent,stroke:#2563eb,stroke-width:2px
    style J fill:transparent,stroke:#2563eb,stroke-width:2px,stroke-dasharray:6 4
```

| Étape | k6 | JMeter |
|---|---|---|
| Écrire le scénario | fichier JavaScript de 26 à 33 lignes | plan XML produit par l'interface graphique, 225 à 278 lignes |
| Décrire la charge | `stages`, natif | plugin *Ultimate Thread Group* |
| Vérifier les seuils | `thresholds`, natif | `check-thresholds.js` (81 lignes) |
| Lire les résultats | résumé dans la console | rapport HTML : courbes dans le temps, percentiles, threads actifs |

## 5. Où chaque mesure est prise

```mermaid
flowchart LR
    G["⚡☕ Générateur<br/>k6 ou JMeter"] -->|"① ouverture de la connexion TCP"| N(("réseau"))
    N -->|"② requête"| A["🟢 sut-api<br/>attente fixe<br/>15 ms ou 60 ms"]
    A -->|"③ réponse"| G
    A -.->|"compteurs internes"| M["GET /metrics<br/>api_http_requests_total<br/>api_http_duration_avg_ms"]
    M -.-> P["📈 Prometheus"] -.-> F["📊 Grafana"]

    classDef gen fill:#dbeafe,stroke:#2563eb,color:#0b1f44
    classDef sut fill:#dcfce7,stroke:#16a34a,color:#052e16
    classDef obs fill:#fef3c7,stroke:#d97706,color:#3b2203
    classDef ext fill:#f3f4f6,stroke:#6b7280,color:#111827
    class G gen
    class A sut
    class M,P,F obs
    class N ext
```

| Qui mesure | Mesure | Ce qu'elle couvre |
|---|---|---|
| k6 | `http_req_duration` | ② et ③ : la connexion ① est mesurée à part et **n'est pas incluse** |
| JMeter | temps écoulé (*elapsed*) | ①, ② et ③ : la connexion **est incluse** ; `compare.js` la retire pour comparer à k6 |
| sut-api | `api_http_duration_avg_ms` | le temps passé dans l'API, en **moyenne depuis son démarrage**, pas la moyenne de l'instant |
| Grafana | `rate(api_http_requests_total[15s])` | le débit en requêtes par seconde, sur une fenêtre glissante de 15 s |

La latence moyenne de Grafana se lit avec prudence : pendant un spike, des milliers de requêtes rapides la font
baisser, sans que l'API devienne plus rapide. Les appels à `/metrics` ne sont pas comptés.

## 6. Le chemin réseau change la mesure

```mermaid
flowchart LR
    subgraph UB["🐧 Ubuntu · Docker Engine directement sur le système"]
        direction LR
        u1["⚡ k6 sur la machine"] -->|"localhost:3000"| u2["🟢 sut-api"]
    end

    subgraph WI["🖥️ Windows · Docker Desktop"]
        direction LR
        w1["⚡ k6 en conteneur<br/>variante k6-hote"] -->|"port publié 3000"| w2["🔁 relais de port<br/>Windows ↔ machine virtuelle"]
        subgraph VM["machine virtuelle Linux · 4 vCPU"]
            w4["⚡ k6 ou ☕ JMeter<br/>en conteneur"] -->|"sut-api:3000<br/>réseau interne"| w3["🟢 sut-api"]
        end
        w2 --> w3
    end

    classDef gen fill:#dbeafe,stroke:#2563eb,color:#0b1f44
    classDef sut fill:#dcfce7,stroke:#16a34a,color:#052e16
    classDef slow fill:#fee2e2,stroke:#dc2626,color:#450a0a
    class u1,w1,w4 gen
    class u2,w3 sut
    class w2 slow
    style UB fill:transparent,stroke:#6b7280,stroke-width:2px
    style WI fill:transparent,stroke:#6b7280,stroke-width:2px
    style VM fill:transparent,stroke:#0284c7,stroke-dasharray:6 4
```

| Chemin | p95 du spike (k6) |
|---|---|
| Ubuntu, `localhost:3000` | 18,1 ms |
| Windows, réseau interne de Docker (`sut-api:3000`) | 18,8 ms |
| Windows, port publié, à travers le relais | 34,5 ms |

Sous Windows, Docker tourne dans une machine virtuelle : passer par le port publié traverse un relais qui a ajouté
environ 16 ms au p95. Sous Ubuntu, ce relais n'existe pas. **Pour comparer deux outils, les faire tourner en
conteneur et viser `sut-api:3000`** : c'est ce que fait `load-tests/jmeter/compare/compare.js`.

## 7. Intégration continue

```mermaid
flowchart TB
    EV(["🔔 push ou pull request sur main"])
    EV --> K
    EV --> J

    subgraph K["⚡ perf-k6.yml"]
        direction TB
        ka["checkout"] --> kb["docker compose up<br/>pile k6"] --> kc["attendre sut-api"] --> kd["installer k6<br/>grafana/setup-k6-action"] --> ke["k6 run ramp-up.js"] --> kf["k6 run spike.js"]
    end

    subgraph J["☕ perf-jmeter.yml · aussi lancé à la main"]
        direction TB
        ja["checkout"] --> jb["run.sh smoke"] --> jc["run.sh ramp-up"] --> jd["run.sh spike"] --> je["📦 artefact rapports-jmeter<br/>rapports HTML + .jtl"]
    end

    K --> Z["docker compose down"]
    J --> Z

    classDef gen fill:#dbeafe,stroke:#2563eb,color:#0b1f44
    classDef ext fill:#f3f4f6,stroke:#6b7280,color:#111827
    class ka,kb,kc,kd,ke,kf,ja,jb,jc,jd,je gen
    class EV,Z ext
    style K fill:transparent,stroke:#2563eb,stroke-width:2px
    style J fill:transparent,stroke:#2563eb,stroke-width:2px,stroke-dasharray:6 4
```

Dans les deux workflows, un seuil dépassé rend le job rouge. Le workflow JMeter exécute les trois scénarios même si
l'un échoue, pour qu'un échec n'en masque pas un autre, et ne se déclenche que si un fichier qui le concerne a
changé.

## 8. Composants et ports

| Service | Conteneur | Image | Port sur la machine | Rôle |
|---|---|---|---|---|
| api | `sut-api` | construite depuis `api/` (Node.js 22) | 3000 | API testée |
| prometheus | `observability-prometheus` | `prom/prometheus:v2.53.0` | 9090 | collecte des métriques toutes les 2 s |
| grafana | `observability-grafana` | `grafana/grafana:11.0.0` | 30000 (3000 dans le conteneur) | tableau de bord, `admin` / `admin` |
| jmeter | à la demande | `tp-perf/jmeter:5.6.3` | aucun | mesure, en ligne de commande |
| jmeter-gui | à la demande | `tp-perf/jmeter-gui:5.6.3` | 6080, sur `127.0.0.1` seulement | interface graphique noVNC, sans mot de passe |

Grafana se configure seul au démarrage : la source Prometheus (`http://prometheus:9090`, uid `prometheus`) et le
tableau de bord sont lus dans `observability/grafana/`, montés en lecture seule. Ils survivent donc à un `down`.

## 9. Fichiers clés

```text
api/src/server.js                  sut-api : routes, latences fixes, métriques /metrics
load-tests/k6/docker-compose.yml   la pile commune : api, prometheus, grafana
load-tests/k6/scripts/             smoke.js, ramp-up.js, spike.js
load-tests/jmeter/docker-compose.yml   inclut la pile commune, ajoute jmeter et jmeter-gui
load-tests/jmeter/plans/           smoke.jmx, ramp-up.jmx, spike.jmx
load-tests/jmeter/run.ps1, run.sh  lancement d'un scénario : pile, attente, test, rapport, seuils
load-tests/jmeter/check-thresholds.js   verdict JMeter à partir du rapport HTML
load-tests/jmeter/compare/compare.js    comparaison k6 / JMeter sur une même machine
observability/prometheus/prometheus.yml   cible sut-api:3000, relue toutes les 2 s
.github/workflows/                 perf-k6.yml, perf-jmeter.yml
```
