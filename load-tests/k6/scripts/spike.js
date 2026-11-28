import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';

export const options = {
  stages: [
    { duration: '10s', target: 5 },   // Charge de base
    { duration: '5s',  target: 80 },  // Pic brutal vers 80 VUs
    { duration: '15s', target: 80 },  // Maintien du pic
    { duration: '5s',  target: 5 },   // Retour rapide au calme
    { duration: '10s', target: 0 },   // Fin du test
  ],
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<800'],
  },
};

export default function () {
  const res = http.get(`${BASE_URL}/items`);
  check(res, {
    'GET /items statut 200': (r) => r.status === 200,
  });
  sleep(0.2);
}
