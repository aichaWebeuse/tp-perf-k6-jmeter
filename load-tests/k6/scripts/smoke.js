import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 5,
  duration: '15s',
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<300'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';

export default function () {
  const resItems = http.get(`${BASE_URL}/items`);
  check(resItems, {
    'GET /items statut 200': (r) => r.status === 200,
  });

  const payload = JSON.stringify({ amount: 5000, currency: 'XOF' });
  const resTx = http.post(`${BASE_URL}/transactions`, payload, {
    headers: { 'Content-Type': 'application/json' },
  });
  check(resTx, {
    'POST /transactions statut 201': (r) => r.status === 201,
  });

  sleep(1);
}
