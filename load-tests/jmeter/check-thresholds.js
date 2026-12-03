// Équivalent des "thresholds" k6 : JMeter n'en a pas nativement.
// Lit le statistics.json du rapport HTML et sort en code 1 si un seuil est dépassé (utile en CI).
// Usage : node check-thresholds.js <dossier_rapport> <smoke|ramp-up|spike>
const fs = require('fs');
const path = require('path');

// Mêmes seuils que les scripts k6
const THRESHOLDS = {
  smoke:     { maxErrorPct: 1, maxP95: 300 }, // http_req_failed<0.01, p(95)<300
  'ramp-up': { maxErrorPct: 2, maxP95: 500 }, // http_req_failed<0.02, p(95)<500
  spike:     { maxErrorPct: 5, maxP95: 800 }, // http_req_failed<0.05, p(95)<800
};

const [, , reportDir, scenario] = process.argv;
const t = THRESHOLDS[scenario];
if (!reportDir || !t) {
  console.error('Usage : node check-thresholds.js <dossier_rapport> <smoke|ramp-up|spike>');
  process.exit(2);
}
const stats = JSON.parse(fs.readFileSync(path.join(reportDir, 'statistics.json'), 'utf8'));
const total = stats.Total;

const results = [
  { name: `taux d'erreur < ${t.maxErrorPct} %`, value: `${total.errorPct.toFixed(2)} %`, ok: total.errorPct < t.maxErrorPct },
  { name: `p(95) < ${t.maxP95} ms`, value: `${total.pct2ResTime.toFixed(0)} ms`, ok: total.pct2ResTime < t.maxP95 },
];

console.log(`\nThresholds [${scenario}] - ${total.sampleCount} requêtes, ${total.throughput.toFixed(1)} req/s`);
for (const r of results) console.log(`  ${r.ok ? '✓' : '✗'} ${r.name.padEnd(22)} -> ${r.value}`);
const failed = results.some((r) => !r.ok);
console.log(failed ? '\n✗ SEUILS DÉPASSÉS\n' : '\n✓ Tous les seuils sont respectés\n');
process.exit(failed ? 1 : 0);
