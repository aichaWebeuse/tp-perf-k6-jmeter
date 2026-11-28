import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';

export const options = {
  stages: [
    { duration: '15s', target: 10 }, // Montée progressive vers 10 VUs
    { duration: '20s', target: 30 }, // Montée vers 30 VUs
    { duration: '15s', target: 0 },  // Descente progressive vers 0 VU
  ],
  thresholds: {
    http_req_failed: ['rate<0.02'],
    http_req_duration: ['p(95)<500'],
  },
};

export default function () {
  const resItems = http.get(`${BASE_URL}/items`);
  check(resItems, {
    'GET /items statut 200': (r) => r.status === 200,
  });

  const payload = JSON.stringify({ amount: 1500, currency: 'XOF' });
  const resTx = http.post(`${BASE_URL}/transactions`, payload, {
    headers: { 'Content-Type': 'application/json' },
  });
  check(resTx, {
    'POST /transactions statut 201': (r) => r.status === 201,
  });

  sleep(0.5);
}
