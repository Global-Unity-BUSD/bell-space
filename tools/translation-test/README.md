# Translation test

Measures whether a machine translator can run on the school server next to the
website and database: memory, speed, the website's response times while it
translates, and the translations themselves. Nothing here is part of Bell Space.

Results of the first run (Opus-MT, 2026-12-01):
[../../docs/translation-test-2026-12-01.md](../../docs/translation-test-2026-12-01.md).

## Files

| File | What it does |
| --- | --- |
| `make_samples.py` | Writes `samples.json`: 8 app texts in all four languages (from `apps/src/i18n/`) and 7 English announcement and chat lines |
| `samples.json` | The texts used on 2026-12-01 |
| `Dockerfile` | Downloads the six Opus-MT models (`Helsinki-NLP/opus-mt-…`), compresses them to int8 with CTranslate2, and builds a small image that runs `bench.py` |
| `bench.py` | Translates every text in every direction (through English when neither side is English), times each one, scores it against the app's own translation (chrF), and records memory; writes `/out/results.json` |
| `probe.py` | Calls `GET /v1/updates` every 50 ms and reports the response times |
| `results/` | Raw results of each run |

## Run it

Needs Docker Desktop and Python 3. The build downloads about 2 GB (PyTorch for the
conversion step and the models) and takes 5 to 15 minutes; the image is 1.3 GB.

1. Texts (only if the app texts changed):
   ```powershell
   python tools\translation-test\make_samples.py . tools\translation-test\samples.json
   ```
2. Build:
   ```powershell
   docker build -t bellspace-mt-test tools\translation-test
   ```
3. Start Bell Space in Docker (`cd deploy; docker compose up -d`) and share 4 cores
   between the database and the server, like the planned school server:
   ```powershell
   docker update --cpuset-cpus 0-3 deploy-db-1 deploy-server-1
   ```
4. Measure the website idle, then run the translator (2 cores, 1 GB, no swap) and
   measure again while it works. Use the server's port from `deploy/.env` (8788 here):
   ```powershell
   python tools\translation-test\probe.py 20 idle http://127.0.0.1:8788
   docker run -d --name mt-bench --cpuset-cpus 0-3 --cpus 2 --memory 1g --memory-swap 1g -e THREADS=2 -v "${PWD}\tools\translation-test\results:/out" bellspace-mt-test
   python tools\translation-test\probe.py 25 while_translating http://127.0.0.1:8788
   docker logs mt-bench
   ```
   `docker stats mt-bench` shows the memory while it runs. The run writes
   `results/results.json`; rename it to `results/<date>-<model>.json`.
5. Clean up:
   ```powershell
   docker rm mt-bench
   docker update --cpuset-cpus 0-7 deploy-db-1 deploy-server-1
   ```
   `docker image rm bellspace-mt-test` frees the 1.3 GB.

## Trying another model

Change the model list in the `Dockerfile` and the pairs in `bench.py` (`model()` and
the load loop). A model that covers every language in one file (NLLB-200, M2M-100)
needs its own `step()`: see the model's CTranslate2 example. Keep the same
`samples.json` and limits so the results compare with earlier runs.
