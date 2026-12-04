// Équivalent des "thresholds" k6 : JMeter n'en a pas nativement.
// Lit le statistics.json du rapport HTML et sort en code 1 si un seuil est dépassé (utile en CI).
// Usage : node check-thresholds.js <dossier_rapport> <smoke|ramp-up|spike>
//
// Verdict BLOQUANT : mêmes seuils que les scripts k6, sur l'ensemble des requêtes
// (k6 : http_req_failed et http_req_duration sans filtre).
// Lecture SLO par endpoint : le même engagement, appliqué à chaque opération, en
// particulier POST /transactions (le paiement, l'opération critique). Indicative :
// les scripts k6 n'ont pas de seuil par endpoint, le verdict reste celui de k6.
//
// Deux différences de définition, toutes deux PLUS STRICTES que k6 :
//  - errorPct compte les erreurs HTTP ET les assertions en échec
//    (un check k6 raté n'entre pas dans http_req_failed) ;
//  - le temps JMeter (elapsed) inclut l'établissement de la connexion TCP,
//    que http_req_duration exclut.
const fs = require('fs');
const path = require('path');

// Mêmes seuils que les scripts k6
const THRESHOLDS = {
  smoke:     { maxErrorPct: 1, maxP95: 300 }, // http_req_failed<0.01, p(95)<300
  'ramp-up': { maxErrorPct: 2, maxP95: 500 }, // http_req_failed<0.02, p(95)<500
  spike:     { maxErrorPct: 5, maxP95: 800 }, // http_req_failed<0.05, p(95)<800
};
// Opérations critiques, nommées dans la lecture SLO
const CRITIQUES = { 'POST /transactions': 'paiement' };

const [, , reportDir, scenario] = process.argv;
const t = THRESHOLDS[scenario];
if (!reportDir || !t) {
  console.error('Usage : node check-thresholds.js <dossier_rapport> <smoke|ramp-up|spike>');
  process.exit(2);
}
const statsFile = path.join(reportDir, 'statistics.json');
if (!fs.existsSync(statsFile)) {
  console.error(`${statsFile} introuvable : le rapport HTML n'a pas été généré (voir results/*.log).`);
  process.exit(1);
}
const stats = JSON.parse(fs.readFileSync(statsFile, 'utf8'));
const total = stats.Total;

const results = [
  { name: `taux d'erreur < ${t.maxErrorPct} %`, value: `${total.errorPct.toFixed(2)} %`, ok: total.errorPct < t.maxErrorPct },
  { name: `p(95) < ${t.maxP95} ms`, value: `${total.pct2ResTime.toFixed(0)} ms`, ok: total.pct2ResTime < t.maxP95 },
];
const endpoints = Object.entries(stats)
  .filter(([label]) => label !== 'Total')
  .map(([label, s]) => ({
    label, critique: CRITIQUES[label], n: s.sampleCount,
    p95: s.pct2ResTime, err: s.errorPct,
    ok: s.pct2ResTime < t.maxP95 && s.errorPct < t.maxErrorPct,
  }));
const failed = results.some((r) => !r.ok);

console.log(`\nThresholds [${scenario}] - ${total.sampleCount} requêtes, ${total.throughput.toFixed(1)} req/s`);
for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name.padEnd(22)} -> ${r.value}`);
console.log('\nLecture SLO par endpoint (indicative, non bloquante) :');
for (const e of endpoints) {
  const nom = e.critique ? `${e.label} (${e.critique})` : e.label;
  console.log(`  ${e.ok ? '✓' : '✗'} ${nom.padEnd(30)} p95 ${e.p95.toFixed(0).padStart(4)} ms / ${t.maxP95}` +
    `  erreurs ${e.err.toFixed(2)} % / ${t.maxErrorPct} %  (${e.n} req.)`);
}
console.log(failed ? '\n✗ SEUILS DÉPASSÉS\n' : '\n✓ Tous les seuils sont respectés\n');

// Résumé affiché sur la page du job GitHub Actions
if (process.env.GITHUB_STEP_SUMMARY) {
  const md = [
    `### JMeter - ${scenario} : ${failed ? '✗ seuils dépassés' : '✓ seuils respectés'}`,
    '',
    `${total.sampleCount} requêtes, ${total.throughput.toFixed(1)} req/s`,
    '',
    '| Seuil (identique à k6) | Mesuré | |', '|---|---|---|',
    ...results.map((r) => `| ${r.name} | ${r.value} | ${r.ok ? '✓' : '✗'} |`),
    '',
    '| Endpoint (lecture SLO, indicative) | Requêtes | p95 | Erreurs | |', '|---|---|---|---|---|',
    ...endpoints.map((e) => `| ${e.label}${e.critique ? ` (**${e.critique}**)` : ''} | ${e.n} | ${e.p95.toFixed(0)} ms | ${e.err.toFixed(2)} % | ${e.ok ? '✓' : '✗'} |`),
    '', '',
  ].join('\n');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
}
process.exit(failed ? 1 : 0);
