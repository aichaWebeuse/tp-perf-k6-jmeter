#!/usr/bin/env node
// Comparaison k6 / JMeter sur UNE MÊME machine, dans des conditions identiques.
//
//   node load-tests/jmeter/compare/compare.js [--runs 3] [--scenarios smoke,ramp-up,spike]
//                                             [--variantes k6,jmeter,jmeter-reconnexion] [--sans-echauffement]
//   node load-tests/jmeter/compare/compare.js --reanalyser load-tests/jmeter/results/compare-<date>
//
// Méthode (détaillée dans load-tests/jmeter/README.md) :
//  1. k6 ET JMeter tournent en conteneur, sur le même réseau Docker, et visent http://sut-api:3000 :
//     même chemin réseau. Les scripts k6 sont montés en lecture seule, jamais modifiés.
//  2. Échauffement non mesuré de l'API (Node.js compile son code à chaud, comme la JVM).
//  3. N répétitions, ordre des outils alterné d'une répétition à l'autre ; médiane [min-max].
//  4. docker stats pendant la fenêtre de charge maximale : CPU du générateur et de l'API.
//  5. Mêmes définitions pour les deux outils, calculées ici sur les données brutes (.jtl, CSV k6).
//
// Variantes : k6 | jmeter | jmeter-reconnexion (ancien comportement : connexion TCP neuve à chaque
// itération) | k6-hote (k6 passe par le port publié sur l'hôte : host.docker.internal:3000)
// | k6-charge-cpu (k6 pendant qu'un conteneur consomme --charge-cpu vCPU, 1 par défaut : teste si la
// consommation CPU de JMeter suffit à expliquer ses temps plus longs).
// Sorties : load-tests/jmeter/results/compare-<date>/ (tableau.md, mesures.json, données brutes).
// --reanalyser recalcule tableau.md et mesures.json depuis les données brutes d'une campagne,
// sans relancer les tests.
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const JMETER_DIR = path.resolve(__dirname, '..');
const K6_SCRIPTS = path.resolve(__dirname, '../../k6/scripts');
const COMPOSE = ['compose', '-f', path.join(JMETER_DIR, 'docker-compose.yml')];
const K6_IMAGE = process.env.K6_IMAGE || 'grafana/k6:2.4.0';
// Durée nominale des scénarios (stages k6) : base du débit, identique pour les deux outils
const DUREE = { smoke: 15, 'ramp-up': 50, spike: 45 };
// Fenêtre de charge maximale (secondes après la 1re requête), d'après les stages k6 :
// smoke 5 VU ; ramp-up 25 -> 30 -> 20 VU ; spike plateau de 80 VU (1 s de marge après la montée)
const FENETRE = { smoke: [2, 14], 'ramp-up': [30, 40], spike: [16, 30] };

// ------------------------------------------------------------------ arguments
const args = process.argv.slice(2);
const opt = (nom, def) => { const i = args.indexOf(nom); return i >= 0 ? args[i + 1] : def; };
const RUNS = Number(opt('--runs', 3));
const SCENARIOS = opt('--scenarios', 'smoke,ramp-up,spike').split(',');
const VARIANTES = opt('--variantes', 'k6,jmeter,jmeter-reconnexion').split(',');
const ECHAUFFEMENT = !args.includes('--sans-echauffement');
const REANALYSER = opt('--reanalyser', null);
const CHARGE_CPU = Number(opt('--charge-cpu', 1));

// ------------------------------------------------------------------ outils
function exec(cmd, argv, { silencieux = true, cwd } = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, argv, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; if (!silencieux) process.stdout.write(d); });
    p.stderr.on('data', (d) => { out += d; if (!silencieux) process.stderr.write(d); });
    p.on('close', (code) => resolve({ code, out }));
  });
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// CSV avec champs éventuellement entre guillemets (messages d'erreur JMeter/k6)
function ligneCsv(l) {
  const champs = []; let cur = ''; let q = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { champs.push(cur); cur = ''; } else cur += c;
  }
  champs.push(cur); return champs;
}
function lireCsv(fichier) {
  const lignes = fs.readFileSync(fichier, 'utf8').split(/\r?\n/).filter(Boolean);
  const entete = ligneCsv(lignes.shift());
  return lignes.map((l) => { const c = ligneCsv(l); return Object.fromEntries(entete.map((h, i) => [h, c[i]])); });
}
// Percentile par interpolation linéaire : la méthode de k6, appliquée aux deux outils
function pct(valeurs, p) {
  const s = [...valeurs].sort((a, b) => a - b); if (!s.length) return NaN;
  const i = p * (s.length - 1); const lo = s[Math.floor(i)]; const hi = s[Math.ceil(i)];
  return lo + (hi - lo) * (i - Math.floor(i));
}
const moyenne = (a) => a.reduce((x, y) => x + y, 0) / a.length;

// ------------------------------------------------------------------ docker stats en tâche de fond
function echantillonnerCpu() {
  const mesures = []; let actif = true;
  const boucle = (async () => {
    while (actif) {
      const t = Date.now();
      const { out } = await exec('docker', ['stats', '--no-stream', '--format', '{{.Name}};{{.CPUPerc}}']);
      for (const l of out.split(/\r?\n/)) {
        const [nom, cpu] = l.split(';');
        if (nom && cpu) mesures.push({ t, nom, cpu: parseFloat(cpu) });
      }
    }
  })();
  return async () => { actif = false; await boucle; return mesures; };
}
function cpuFenetre(mesures, nom, debut, fin) {
  const v = mesures.filter((m) => m.nom === nom && m.t >= debut && m.t <= fin).map((m) => m.cpu);
  return v.length ? { moy: moyenne(v), max: Math.max(...v) } : { moy: NaN, max: NaN };
}

// ------------------------------------------------------------------ lecture des données brutes
// k6 : regroupe les métriques d'une même requête (k6 écrit http_reqs puis les http_req_* qui la décrivent)
function lireK6(dossier, id) {
  const reqs = []; let iterations = 0; let courante = null;
  for (const l of lireCsv(path.join(dossier, `${id}.csv`))) {
    const v = Number(l.metric_value);
    if (l.metric_name === 'http_reqs') {
      // horodatage en ms (K6_CSV_TIME_FORMAT=unix_milli) ; en secondes dans les anciennes campagnes
      const ts = Number(l.timestamp);
      courante = { ts: ts > 1e12 ? ts : ts * 1000, label: `${l.method} ${new URL(l.url).pathname}` };
      reqs.push(courante);
    } else if (l.metric_name === 'iterations') iterations++;
    else if (courante) {
      if (l.metric_name === 'http_req_duration') courante.dur = v;
      if (l.metric_name === 'http_req_blocked') courante.blocked = v;
      if (l.metric_name === 'http_req_connecting') courante.con = v;
      if (l.metric_name === 'http_req_failed') courante.echec = v === 1;
    }
  }
  return { iterations, reqs: reqs.map((q) => ({
    ts: q.ts, label: q.label, echec: q.echec,
    horsConnexion: q.dur, // définition k6 : http_req_duration
    // ≈ elapsed JMeter. blocked = attente d'une connexion, DNS et connexion TCP COMPRIS
    // (connecting en est une partie : l'ajouter le compterait deux fois)
    avecConnexion: q.dur + (q.blocked || 0),
    nouvelleConnexion: q.con > 0,
  })) };
}
function lireJMeter(dossier, id) {
  const reqs = lireCsv(path.join(dossier, `${id}.jtl`)).map((l) => ({
    ts: Number(l.timeStamp), label: l.label, echec: l.success !== 'true',
    avecConnexion: Number(l.elapsed), // définition JMeter : elapsed (connexion comprise)
    horsConnexion: Number(l.elapsed) - Number(l.Connect), // ≈ http_req_duration k6
    nouvelleConnexion: Number(l.Connect) > 0, // résolution 1 ms : sous-estime légèrement
  }));
  return { iterations: reqs.filter((q) => q.label === 'GET /items').length, reqs };
}

// ------------------------------------------------------------------ exécution d'un outil
async function lancerK6(scenario, id, sortie, viaHote) {
  const argv = ['run', '--rm', '--name', 'cmp-k6', '-e', 'K6_CSV_TIME_FORMAT=unix_milli'];
  if (typeof process.getuid === 'function') argv.push('--user', `${process.getuid()}:${process.getgid()}`); // Linux : fichiers à l'utilisateur
  if (viaHote) argv.push('--add-host', 'host.docker.internal:host-gateway');
  else argv.push('--network', RESEAU);
  argv.push('-v', `${K6_SCRIPTS}:/scripts:ro`, '-v', `${sortie}:/out`, K6_IMAGE, 'run', '-q',
    '--out', `csv=/out/${id}.csv`, '-e', `BASE_URL=http://${viaHote ? 'host.docker.internal' : 'sut-api'}:3000`,
    `/scripts/${scenario}.js`);
  const r = await exec('docker', argv);
  fs.writeFileSync(path.join(sortie, `${id}.console.txt`), r.out);
  return lireK6(sortie, id);
}

async function lancerJMeter(scenario, id, dossierRel, reconnexion) {
  const argv = [...COMPOSE, '--profile', 'runner', 'run', '--rm', '--name', 'cmp-jmeter', 'jmeter',
    '-n', '-t', `plans/${scenario}.jmx`, '-q', 'user.properties', '-Jhost=sut-api', '-Jport=3000',
    '-l', `${dossierRel}/${id}.jtl`, '-j', `${dossierRel}/${id}.log`];
  if (reconnexion) argv.push('-Jhttpclient.reset_state_on_thread_group_iteration=true');
  await exec('docker', argv);
  return lireJMeter(path.join(JMETER_DIR, dossierRel), id);
}

// ------------------------------------------------------------------ indicateurs d'une exécution
function resumer(res, cpu, scenario) {
  const { reqs } = res;
  const t0 = Math.min(...reqs.map((q) => q.ts));
  const [a, b] = FENETRE[scenario];
  const pic = reqs.filter((q) => q.ts >= t0 + a * 1000 && q.ts < t0 + b * 1000).map((q) => q.horsConnexion);
  const hc = reqs.map((q) => q.horsConnexion);
  const r = {
    requetes: reqs.length, iterations: res.iterations, debit: reqs.length / DUREE[scenario],
    erreurs: (100 * reqs.filter((q) => q.echec).length) / reqs.length,
    moy: moyenne(hc), p95: pct(hc, 0.95), p95Pic: pct(pic, 0.95),
    p95AvecConnexion: pct(reqs.map((q) => q.avecConnexion), 0.95),
    max: Math.max(...hc), connexions: reqs.filter((q) => q.nouvelleConnexion).length,
  };
  if (cpu) {
    const g = cpuFenetre(cpu.mesures, cpu.generateur, t0 + a * 1000, t0 + b * 1000);
    const api = cpuFenetre(cpu.mesures, 'sut-api', t0 + a * 1000, t0 + b * 1000);
    const charge = cpuFenetre(cpu.mesures, 'cmp-charge', t0 + a * 1000, t0 + b * 1000);
    Object.assign(r, { cpuGen: g.moy, cpuGenMax: g.max, cpuApi: api.moy, cpuCharge: charge.moy });
  }
  return r;
}

// ------------------------------------------------------------------ tableau : médiane [min-max]
function ecrireResultats(sortie, env, mesures) {
  const f = (vals, dec) => {
    const v = vals.filter((x) => Number.isFinite(x));
    if (!v.length) return '';
    const m = pct(v, 0.5).toFixed(dec);
    return v.length > 1 ? `${m} [${Math.min(...v).toFixed(dec)}-${Math.max(...v).toFixed(dec)}]` : m;
  };
  const cols = [['Requêtes', 'requetes', 0], ['Débit (req/s)', 'debit', 1],
    ['Moy. (ms)', 'moy', 1], ['p95 (ms)', 'p95', 1], ['p95 au pic (ms)', 'p95Pic', 1],
    ['p95 avec connexion (ms)', 'p95AvecConnexion', 1], ['Max (ms)', 'max', 0], ['Erreurs (%)', 'erreurs', 2],
    ['Connexions TCP', 'connexions', 0], ['CPU générateur moy. (%)', 'cpuGen', 0],
    ['CPU générateur max (%)', 'cpuGenMax', 0], ['CPU API moy. (%)', 'cpuApi', 0],
    ['CPU charge ajoutée moy. (%)', 'cpuCharge', 0],
  ].filter(([, k]) => mesures.some((m) => Number.isFinite(m[k]))); // colonne affichée si elle a une valeur
  // ordre des scénarios et des variantes : celui de la 1re répétition
  const ordre = (cle) => [...new Set(mesures.filter((m) => m.run === 1).map((m) => m[cle]))];
  const lignes = [
    `# Comparaison k6 / JMeter - même machine (${env.date})`, '',
    `- Hôte : ${env.hote} ; ${env.docker}`, `- ${env.k6} ; ${env.jmeter} ; réseau Docker \`${env.reseau}\``,
    `- ${env.runs} répétition(s), ordre alterné ; valeurs : médiane [min-max]`,
    '- Temps de réponse hors établissement de connexion, comme `http_req_duration` de k6 (JMeter : elapsed - Connect) ;',
    '  « avec connexion » : définition JMeter (k6 : http_req_duration + http_req_blocked). Même calcul de percentile.',
    `- Débit = requêtes / durée nominale (${Object.entries(DUREE).map(([s, d]) => `${s} ${d} s`).join(', ')})`,
    `- Pic = fenêtre de charge maximale après la 1re requête (${Object.entries(FENETRE).map(([s, [a, b]]) => `${s} ${a}-${b} s`).join(', ')}) :`,
    '  p95 au pic et CPU (docker stats ; 100 % = 1 vCPU, l\'API est limitée à 1 vCPU)',
    ...(mesures.some((m) => m.variante === 'k6-charge-cpu')
      ? ['- k6-charge-cpu : k6 pendant qu\'un conteneur de boucles actives consomme du CPU (colonne « charge ajoutée »)'] : []),
    '', `| Scénario | Variante | ${cols.map((c) => c[0]).join(' | ')} |`, `|---|---|${cols.map(() => '---').join('|')}|`,
  ];
  for (const scenario of ordre('scenario')) {
    for (const variante of ordre('variante')) {
      const m = mesures.filter((x) => x.scenario === scenario && x.variante === variante);
      if (m.length) lignes.push(`| ${scenario} | ${variante} | ${cols.map(([, k, d]) => f(m.map((x) => x[k]), d)).join(' | ')} |`);
    }
  }
  const tableau = lignes.join('\n') + '\n';
  fs.writeFileSync(path.join(sortie, 'tableau.md'), tableau);
  fs.writeFileSync(path.join(sortie, 'mesures.json'), JSON.stringify({ env, mesures }, null, 2));
  console.log(`\n${tableau}\n>> Résultats : ${sortie}`);
}

// ------------------------------------------------------------------ réanalyse d'une campagne
function reanalyser(dossier) {
  const sortie = path.resolve(dossier);
  const { env, mesures: anciennes } = JSON.parse(fs.readFileSync(path.join(sortie, 'mesures.json'), 'utf8'));
  const mesures = anciennes.map((m) => {
    const id = m.id || `${m.scenario}-${m.variante}-${m.run}`;
    const res = m.variante.startsWith('k6') ? lireK6(sortie, id) : lireJMeter(sortie, id);
    const fCpu = path.join(sortie, `${id}.cpu.json`);
    const cpu = fs.existsSync(fCpu) ? JSON.parse(fs.readFileSync(fCpu, 'utf8')) : null;
    // sans échantillons CPU bruts (anciennes campagnes), on garde les valeurs déjà calculées
    const anciensCpu = { cpuGen: m.cpuGen, cpuGenMax: m.cpuGenMax, cpuApi: m.cpuApi };
    return { run: m.run, scenario: m.scenario, variante: m.variante, id, ...(cpu ? {} : anciensCpu), ...resumer(res, cpu, m.scenario) };
  });
  ecrireResultats(sortie, env, mesures);
}

// ------------------------------------------------------------------ programme principal
let RESEAU;
async function campagne() {
  const horodatage = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const dossierRel = `results/compare-${horodatage}`;
  const sortie = path.join(JMETER_DIR, dossierRel);
  fs.mkdirSync(sortie, { recursive: true });

  console.log('>> Démarrage de la stack et construction de l\'image JMeter');
  for (const argv of [[...COMPOSE, 'up', '-d', '--build'], [...COMPOSE, '--profile', 'runner', 'build', 'jmeter']]) {
    const r = await exec('docker', argv);
    if (r.code !== 0) { console.error(r.out); process.exit(1); }
  }
  RESEAU = (await exec('docker', ['inspect', 'sut-api', '--format', '{{range $k, $v := .NetworkSettings.Networks}}{{$k}}{{end}}'])).out.trim();
  const env = {
    date: new Date().toISOString(),
    hote: `${process.platform} ${require('os').cpus().length} CPU logiques`,
    docker: (await exec('docker', ['info', '--format', 'Docker {{.ServerVersion}}, VM {{.NCPU}} vCPU, {{.MemTotal}} o'])).out.trim(),
    k6: (await exec('docker', ['run', '--rm', K6_IMAGE, 'version'])).out.trim().split('\n')[0],
    jmeter: 'JMeter 5.6.3, Java 17 (image tp-perf/jmeter:5.6.3)', reseau: RESEAU, runs: RUNS,
  };
  console.log(env);

  if (ECHAUFFEMENT) {
    console.log('>> Échauffement (non mesuré) : k6 smoke + JMeter smoke');
    await lancerK6('smoke', 'echauffement-k6', sortie, false);
    await lancerJMeter('smoke', 'echauffement-jmeter', dossierRel, false);
  }

  const mesures = [];
  for (let run = 1; run <= RUNS; run++) {
    for (const scenario of SCENARIOS) {
      // ordre alterné : une dérive (température, tâche de fond) ne favorise pas toujours le même outil
      const ordre = run % 2 ? VARIANTES : [...VARIANTES].reverse();
      for (const variante of ordre) {
        if (variante === 'jmeter-reconnexion' && scenario === 'smoke') continue; // Thread Group natif : sans objet
        const id = `${scenario}-${variante}-${run}`;
        process.stdout.write(`>> [${run}/${RUNS}] ${scenario} · ${variante} ... `);
        await exec('docker', ['rm', '-f', 'cmp-k6', 'cmp-jmeter', 'cmp-charge']);
        if (variante === 'k6-charge-cpu') {
          // boucles actives, plafonnées à CHARGE_CPU vCPU : simule la consommation de JMeter
          const n = Math.ceil(CHARGE_CPU);
          await exec('docker', ['run', '-d', '--rm', '--name', 'cmp-charge', '--cpus', String(CHARGE_CPU), 'alpine:3.20',
            'sh', '-c', `for i in $(seq ${n}); do (while :; do :; done) & done; wait`]);
          await pause(2000);
        }
        const arreter = echantillonnerCpu();
        const res = variante.startsWith('k6')
          ? await lancerK6(scenario, id, sortie, variante === 'k6-hote')
          : await lancerJMeter(scenario, id, dossierRel, variante === 'jmeter-reconnexion');
        const generateur = variante.startsWith('k6') ? 'cmp-k6' : 'cmp-jmeter';
        const cpu = { generateur, mesures: (await arreter()).filter((m) => ['sut-api', 'cmp-charge', generateur].includes(m.nom)) };
        await exec('docker', ['rm', '-f', 'cmp-charge']);
        fs.writeFileSync(path.join(sortie, `${id}.cpu.json`), JSON.stringify(cpu));
        const r = resumer(res, cpu, scenario);
        mesures.push({ run, scenario, variante, id, ...r });
        console.log(`${r.requetes} req, p95 ${r.p95.toFixed(1)} ms (pic ${r.p95Pic.toFixed(1)}), ${r.connexions} connexions, CPU générateur ${r.cpuGen.toFixed(0)} %`);
        await pause(5000);
      }
    }
  }
  ecrireResultats(sortie, env, mesures);
}

if (REANALYSER) reanalyser(REANALYSER);
else campagne();
