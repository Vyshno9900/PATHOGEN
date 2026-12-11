# Python analysis workflow

Supabase remains the shared authentication, database, private-storage, and realtime service. The browser and native apps use the Supabase SDK with the signed-in user's session and row-level security. This FastAPI service runs sequence QC, bounded local reference matching, and optional local MicrobeRT inference. It does not use a paid AI API or a service-role key.

## Run locally

Use Python 3.11 or 3.12 for the upstream MicrobeRT runtime. Install the service and start it from the repository root:

```powershell
py -3.11 -m venv python_backend/.venv
python_backend/.venv/Scripts/python.exe -m pip install -r python_backend/requirements.txt
python_backend/.venv/Scripts/uvicorn.exe python_backend.app:app --host 127.0.0.1 --port 8000
```

For development, `npm run dev` starts the web app and this API; `npm run mobile` starts Expo and this API.

Set `SUPABASE_URL` and `SUPABASE_ANON_KEY` in the Python process environment before starting it. The API checks each caller's bearer token against Supabase Auth; it does not accept unauthenticated sequences. Set `VITE_PYTHON_API_URL=http://127.0.0.1:8000` for web. Android Emulator uses `EXPO_PUBLIC_PYTHON_API_URL=http://10.0.2.2:8000`; a physical phone needs the computer's private LAN address. Set `CORS_ORIGINS` to the exact web origins you use. Keep the service on localhost/private trusted networks; do not expose it directly to the public internet.

When the optional model is absent, the service still returns sequence QC and reference matches. Its model status is `not_configured`; web/mobile omit the optional model panel until the model is installed. Web/mobile keep local analysis available if no Python URL is configured.

## Optional pretrained model

`install_microbert.ps1` fetches the MIT-licensed JHU APL MicrobeRT source at Git commit `7815b42317c9af5123eeaddca10508d81e3418da` and the taxonomy checkpoint at Hugging Face revision `2347f2e337f9db69f0b76989eb80a40c3dfa1f5d`. The DNABERT-2 taxonomy weight bundle is about 1 GB. It also contains an upstream serialized `data_processor.pkl`; the service only uses the pinned official bundle. Do not install a pickle or model from an untrusted source.

Install the upstream runtime in a dedicated Python 3.11 environment using its documented setup (`pip install -e .`) and install `huggingface_hub`, then run:

```powershell
powershell -ExecutionPolicy Bypass -File python_backend/install_microbert.ps1
```

The API passes short reads (up to 1,750 nt, A/C/G/T/N) to the upstream inference CLI. Full IUPAC QC and reference comparison are still available for other sequences. Model output is raw research output, not calibrated confidence or a clinical result. Model execution has not been performed in this workspace because the weights and upstream runtime are not installed.

## Workflow endpoint

`POST /v1/workflows/analyze` accepts up to 100 sequence records and a bounded, user-provided reference set. It normalizes and validates IUPAC input, reports canonical GC percentage, ambiguity counts, composition, reverse complement, and hashes, runs bounded Smith–Waterman reference comparisons, and invokes MicrobeRT only when its source and checkpoint are present. Supabase synchronization and cross-device notifications use Supabase directly from both clients; Python is the analysis workflow service.

## Auth activity stream

Apply `supabase/migrations/202612100002_auth_activity_feed.sql` and then `supabase/migrations/202612100003_auth_activity_authenticated_read.sql` after the initial schema. `GET /v1/auth/events/stream` accepts any signed-in user's `Authorization: Bearer <access-token>` and streams signup and completed password-change events as Server-Sent Events. The feed contains only event type, user ID, and timestamp; it never includes passwords or email addresses. To test it, use a signed-in user's current access token with `curl.exe -N -H "Authorization: Bearer <access-token>" http://127.0.0.1:8000/v1/auth/events/stream`.
