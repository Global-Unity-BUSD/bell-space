"""Website response times: GET /v1/updates (server + database) every 50 ms for N seconds.
  python probe.py <seconds> <label> [server address, default http://127.0.0.1:8788]"""
import json, statistics, sys, time, urllib.request

secs, label = float(sys.argv[1]), sys.argv[2]
base = sys.argv[3] if len(sys.argv) > 3 else 'http://127.0.0.1:8788'
times, errors, end = [], 0, time.time() + secs
while time.time() < end:
    a = time.perf_counter()
    try:
        urllib.request.urlopen(f'{base}/v1/updates', timeout=10).read()
        times.append((time.perf_counter() - a) * 1000)
    except Exception:
        errors += 1
    time.sleep(0.05)
times.sort()
print(json.dumps({'label': label, 'requests': len(times), 'errors': errors,
                  'median_ms': round(statistics.median(times), 1), 'p95_ms': round(times[int(len(times) * .95)], 1),
                  'max_ms': round(times[-1], 1)}))
