import http from 'k6/http';
import { check, sleep } from 'k6';

const base = __ENV.PERF_BASE_URL || 'http://127.0.0.1:4173';
export const options = {
  scenarios: {
    smoke: { executor: 'constant-vus', vus: 1, duration: '10s', startTime: '0s', exec: 'webSmoke' },
    load_100_vu: { executor: 'ramping-vus', startTime: '10s', startVUs: 0, stages: [{ duration: '10s', target: 100 }, { duration: '60s', target: 100 }, { duration: '10s', target: 0 }], exec: 'webLoad' },
    stress: { executor: 'ramping-vus', startTime: '95s', startVUs: 0, stages: [{ duration: '10s', target: 50 }, { duration: '20s', target: 150 }, { duration: '10s', target: 0 }], exec: 'webLoad' },
    spike: { executor: 'ramping-vus', startTime: '140s', startVUs: 0, stages: [{ duration: '1s', target: 200 }, { duration: '10s', target: 200 }, { duration: '1s', target: 0 }], exec: 'webLoad' },
    endurance: { executor: 'constant-vus', startTime: '160s', vus: 20, duration: '5m', exec: 'webLoad' },
  },
  thresholds: { http_req_failed: ['rate<0.05'], http_req_duration: ['p(95)<2000'] },
};

export function webSmoke() {
  const response = http.get(base, { tags: { endpoint_type: 'web_static', test_phase: 'smoke' }, timeout: '10s' });
  check(response, { 'web shell returns HTTP 200': (r) => r.status === 200, 'HTML response is non-empty': (r) => r.body && r.body.length > 0 });
  sleep(1);
}
export function webLoad() {
  const response = http.get(base, { tags: { endpoint_type: 'web_static', test_phase: 'load' }, timeout: '10s' });
  check(response, { 'web shell returns HTTP 200': (r) => r.status === 200 });
  sleep(.4);
}
