# Pathogen Atlas

An offline-first DNA sequence research workspace with a React web client, a native React Native + Expo mobile app, Supabase for shared account data and realtime updates, and a Python workflow API for sequence analysis. It does not require a paid AI API.

## How the sync architecture works

- **Supabase Auth** signs in users on web and mobile.
- **Supabase Postgres + Row Level Security** stores each user's analysis records, results, preferences, and reference metadata. The database is the shared source of truth.
- **Supabase Storage** holds private reference FASTA files (and report files) under owner-scoped paths.
- **Supabase Realtime** notifies other signed-in sessions when database records change. Both apps refresh from Supabase after a change or reconnect.
- **Python FastAPI** runs QC, hashes, bounded reference alignment, and optional local model inference. It validates the caller's Supabase access token against Supabase Auth before accepting sequences. It uses the public anon key for session verification; it does not need a service-role key.
- **Offline behavior:** analyses are saved on the current browser/device first. When connectivity returns, the apps upload them and merge the shared account history. Cloud deletion tombstones prevent a stale device from recreating a deleted analysis.

Online changes appear in other connected sessions as soon as Supabase Realtime delivers them. The exact delay depends on the network and Supabase connection. Offline devices cannot receive changes until they reconnect. Accounts are private; users must sign into the same Supabase account on web and mobile to share data.

## Current implementation status

| Area | Status |
|---|---|
| React + Vite web app | Implemented |
| Native React Native + Expo app | Implemented; device/emulator interaction still needs execution |
| Shared sequence QC and validation | Implemented; 13 core tests passed |
| Python workflow API | Implemented; install dependencies and configure Supabase before use |
| Supabase auth, repositories, offline replay, and realtime subscriptions | Client code and greenfield migration implemented; needs project credentials and live schema application |
| Owner-scoped RLS and private storage | Migration drafted; static policy checks passed; live two-user authorization checks remain |
| Optional MicrobeRT inference | Runtime and weights are not installed; output is marked unavailable until configured |
| Reference FASTA | User-provided, provenance-checked import and private account sync implemented; no dataset supplied |
| Selenium scenarios | 300 cases implemented; 299 passed and one rounding expectation was corrected and passed on targeted rerun; a full rerun is still pending |
| Appium, DevSecOps, and k6 workflows | Implemented; local static UI k6 run completed; Appium needs an Android device; GitHub workflows need a remote dispatch |

The app does not infer pathogen identity from GC content. Sequence similarity, model output, and experimental confirmation are different evidence types. This is not a clinical diagnostic system.

## Start the web app

Requirements: Node.js 24 and npm.

```powershell
npm install
npm run dev
```

`npm run dev` starts the web app and Python FastAPI service together. If the Pathogen API is already running on port 8000, the launcher reuses it instead of trying to start a second copy. Open http://localhost:5173/. Eligible query sequences go to NCBI through the Python service. Supabase credentials are optional for this lookup. The web-only production bundle requires a deployed Python service or reverse proxy at /v1/workflows/.

## Start the mobile app

Requirements: Node.js 24, Android Studio/SDK, and a real device or emulator for native interaction.

```powershell
npm run mobile
```

`npm run mobile` starts Expo and the Python FastAPI service together, reusing the API if it is already running on port 8000. For Android emulator development, set the Python API URL to `http://10.0.2.2:8000`. A physical phone needs the computer's reachable LAN address and matching CORS configuration.

## Start the Python workflow API

Configure `SUPABASE_URL` and `SUPABASE_ANON_KEY` in the Python process environment. The anon key is public; never use a service-role key here. Install and run:

```powershell
cd python_backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app:app --host 0.0.0.0 --port 8000
```

Set `CORS_ORIGINS` to the exact web/mobile development origins if they differ from the defaults. `/health` reports service and optional model availability; `/v1/workflows/analyze` requires a valid signed-in Supabase access token. Without the Python URL, clients can still do local QC and save work offline.

## Configure Supabase

The web and mobile apps use one Supabase project. Copy `web/.env.example` to `web/.env.local` and `mobile/.env.example` to `mobile/.env`, then set the project URL and public anon key. Set the Python API URL in the corresponding files. Restart Vite and Expo after changing environment values.

Apply `supabase/migrations/202612100001_initial_schema.sql` to a **new project** after checking the data-retention behavior. It creates profiles, owner-scoped analysis and reference tables, RLS policies, private storage buckets, and Realtime publication entries. Client sign-in can work before migration, but shared data requires the migration.

For a signed-in-user realtime signup/password-change feed, apply `supabase/migrations/202612100002_auth_activity_feed.sql` and then `supabase/migrations/202612100003_auth_activity_authenticated_read.sql`. Any authenticated user can read the minimal event type, user ID, and timestamp through Supabase Realtime or the FastAPI stream at `GET /v1/auth/events/stream`; passwords, email addresses, and IP addresses are never included. No admin enrollment is required.

Only public anon keys belong in client configuration. Do not put a service-role key, database password, or private credential in the web or mobile app. The Python service validates user sessions through Supabase Auth using the same public anon key.

## Analysis and models

The shared JavaScript package handles FASTA and raw nucleotide input, IUPAC symbols, normalization, QC, hashes, and bounded local alignment for offline operation. When configured and signed in, the Python service is the authoritative workflow for QC, alignment, and optional model inference; the client stores the returned workflow record in Supabase.

No model weights or reference dataset were supplied. MicrobeRT is an optional self-hosted research inference path; its runtime and model bundle are not installed or evaluated here, so inference reports unavailable. Reference labels are similarity evidence only and do not establish pathogenicity.

## QA

Run the shared core tests:

```powershell
npm run test:core
```

Independent GitHub Actions workflows cover Selenium, Appium Android, DevSecOps, and k6 performance. Selenium requires Chrome; Appium requires an Android emulator and built APK. The local k6 run measured the static production web preview, not Supabase, Python, or model inference latency.

## Reports

PDF, Excel, CSV, and JSON exports are generated locally. Authenticated reports can also be stored in the private Supabase report bucket. Sequence content syncs to the user's private Supabase account when signed in so web and mobile can show the same full analysis record.
