# Release audit – AEM Suite 1.0.0

As of 2026-12-02, on `main` at `ff302ae`. This audit answers one question: what is ready for the go-live of version 1.0.0, and what still needs work.

## Summary

**The features are ready.** Every app works as the user guide describes it, and nothing documented is missing. The backend is well tested: 557 unit and integration tests pass, with 97.9% line coverage. No `TODO` or `FIXME` markers remain in the code.

**The release is not ready yet.** Four things must happen before the go-live:

1. Fix the known vulnerabilities in the production dependencies.
2. Decide on the version number and tag the release.
3. Make sure the deployment target can run it (1 GB memory quota, Node.js 24).
4. Let CI build the deployable archive (mtar).

None of these is large. Below them are a few security and operations points to fix or to record as known limits, and some UI flows without automated tests.

| Area | Status | In short |
|---|---|---|
| Features | 🟢 ready | All apps complete and documented |
| Backend tests | 🟢 ready | 557 tests, 97.9% lines, 86.3% branches |
| UI tests (e2e) | 🟡 gaps | 71 Playwright tests. Some flows untested, including the production confirmation |
| Security | 🟡 decide | Roles enforced everywhere; 2 known gaps to fix or accept |
| Dependencies | 🔴 must fix | 11 known vulnerabilities in the server, 3 in the approuter |
| Operations | 🟡 gaps | No log service and no alerting; single instance |
| Release process | 🔴 must fix | Version and tag unclear; CI does not build the mtar |
| Documentation | 🟢 ready | User guide and technical docs current; a few stale planning notes |

## 1. Must do before go-live

### 1.1 Known vulnerabilities in production dependencies 🔴

`npm audit --omit=dev` on 2026-12-02:

| Where | Count | Packages | Fix |
|---|---|---|---|
| Server (`package.json`) | 8 high, 3 moderate | `ws` (memory exhaustion DoS), `engine.io`, `socket.io-*`, `tar`, `follow-redirects`, `hono`, `@hono/node-server`, `node-forge` | `npm audit fix` for most. `ws` comes in through `@cap-js-community/websocket`, where npm only offers a downgrade: add an `overrides` entry for a fixed `ws`, or update the plugin |
| Approuter (`app/router`) | 3 high | `ws`, `follow-redirects`, `@sap/approuter` | `npm audit fix` in `app/router` |

`ws` carries the live view (websocket) and is reachable from outside, so this is the most important item. After the fix, run `npm run verify` and the e2e tests again. Re-check the existing security `overrides` in `package.json` at the same time.

### 1.2 Version number and tag 🔴

- `package.json` and `mta.yaml` say `1.0.0`. `CHANGELOG.md` already has a section **1.0.0 – 2026-10-16**, with 44 entries under **Unreleased** above it. These are the large-message, Download JSON, 10 MB test case, memory and maintenance-review changes.
- No git tag exists.

Decide one of:
- **1.0.0 is the go-live version:** merge "Unreleased" into the 1.0.0 section and give it the go-live date (this is the simplest if 1.0.0 was never deployed to users), or
- **the October version was 1.0.0:** release this as **1.1.0** with `node scripts/set-version.js 1.1.0`.

Then tag the commit that is deployed (`v1.0.0` or `v1.1.0`), so the version can always be traced back to its code.

### 1.3 Deployment target 🔴

- `aem-suite-srv` now needs **1 GB** (`mta.yaml`; it was 512 MB, which crashed with exit 137). The space needs that quota, or the deploy fails.
- `engines` and `.nvmrc` require **Node.js 24**. Check that the Cloud Foundry Node.js buildpack of the landscape offers it.
- Remove the temporary `CDS_CONFIG` override on `aem-suite-srv` if it is still set (`cf unset-env aem-suite-srv CDS_CONFIG`). Its 30 MB live limit undoes the preview protection.

### 1.4 CI builds the release archive 🔴

`.github/workflows/ci.yml` runs typecheck, lint, unit tests with coverage and e2e tests, but never `mbt build`. A broken `cds build --production`, UI build or MTA descriptor is only found at deploy time. Add a build step (`npm run build`) and keep the `.mtar` as a workflow artifact, so the archive that is deployed is the one CI checked.

## 2. Fix before go-live, or accept as known limits

These are not bugs in normal use, but each needs a conscious decision.

### Security

- **Live events are not tied to their owner** (`docs/maintenance-review.md`, B27). `srv/live-service.cds` only requires the Tester role, and no handler checks who joins a websocket context. A Tester who knows the ID of someone else's run or subscription receives its events, including payload previews of up to 512 KB. The IDs are random UUIDs, so the risk is low. Either check the owner when a context is entered, or accept and document it.
- **The token limit for AI clients is lost on restart** (`srv/lib/mcp-oauth.ts`). An AI client's token is limited to `/mcp` through a list held in memory. After a restart, a token issued before it is accepted by all services, with the user's rights, until it expires. This is documented; decide whether it is acceptable.
- **A failed audit write is only logged** (`srv/lib/core/audit.ts`), so a change can happen without an audit entry. The audit log is the app's own table, not the SAP Audit Log service. That is fine unless compliance requires the BTP service.
- **CI grants `contents: write`** to the whole job, pull requests included (`ci.yml:14-15`). It is only needed for the coverage badge: limit it to that step or to pushes on `main`.

### Operations

- **No log service:** `mta.yaml` binds no application logging or Cloud Logging service. Logs exist only in the short `cf logs --recent` buffer. The out-of-memory crash on 2026-12-02 could not be explained for that reason. Bind a logging service before go-live.
- **No monitoring or alerting:** `/health` and `/health/db` exist, but nothing watches them. At least set up an alert on crashes (Alert Notification service, or the platform's app events).
- **Single instance, no zero-downtime deploy:** runs, live subscriptions, held payloads and the AI token list live in the memory of one instance (`instances: 1`). A restart or deploy marks running runs FAILED and ends subscriptions. That is acceptable for a test tool, but deploys should then happen at agreed times, and the limit belongs in the release notes.
- **Backup and restore:** nothing beyond the HANA Cloud defaults is described. Write down what is backed up and how a restore works.

### Tests

- **The production confirmation has no UI test.** The "Send to Production?" prompt of the Run dialog (`app/testcases/webapp/ext/RunDialog.ts`) is the safety net against sending test data to production brokers. Only one backend test covers it. Add an e2e test that the prompt appears, and that Cancel sends nothing.
- **A flaky e2e test:** "exports the brokers as a JSON file" (`e2e/export-import.spec.ts`) failed once and passed on retry in a local CI-like run. Watch it in CI.

### Documentation

- `docs/maintenance-review.md` says "5 Open – decision needed", but only one such item (B27) is listed. It also says CI runs on Node 22; CI uses 24.
- `docs/admin-cleanup-plan.md` calls the scheduled cleanup "v2, open". It is implemented: a daily timer in `srv/lib/cleanup/retention.ts`.

## 3. Later (after 1.0)

| Item | Where |
|---|---|
| Result links are fixed launchpad hashes; testers also see links into the admin-only Brokers app (U8) | `app/runs/annotations.cds` |
| Launchpad tiles, `kindText` and server messages are English only (U19) | `srv/test-service.cds`, launchpad config |
| E2E selectors that depend on generated Fiori elements ids (T6) | `e2e/` |
| Each app's `package.json` repeats the same devDependencies (D9) | `app/*/package.json` |
| No HTTP rate limiting (app-level limits exist for runs, agent runs and subscriptions) | `srv/lib/core/config.ts` |
| Explicit `[production]` profile in `package.json`, so mocked users can never apply there | `package.json` |
| Empty leftover folder `srv/lib/credentials/` | `srv/lib/credentials/` |
| GitHub Actions pinned to commit SHAs instead of `@v4` | `.github/workflows/ci.yml` |
| Dependencies before 1.0 (`@cap-js/cds-typer`, `@cap-js/cds-types`, `cds-plugin-ui5`, all dev-only) and the unmaintained `turndown-plugin-gfm` (runtime) | `package.json` |
| Dependabot or a scheduled `npm audit` in CI | `.github/` |

## 4. Feature status

🟢 = good, 🟡 = partly covered, 🔴 = no tests. "Unit" means the Jest suites in `test/`; "e2e" means the Playwright specs in `e2e/`.

### Test Cases

| Feature | Unit | e2e | Status |
|---|---|---|---|
| Folder tree: create, move, reorder, delete | 🟢 | 🟡 (no drag and drop) | 🟢 |
| Create and edit, validation, name from topic | 🟢 | 🟢 | 🟢 |
| Payload editor, `{{` suggestions, Upload, 10 MB payloads | 🟢 | 🟢 (Upload only checked by hand) | 🟢 |
| Preview | 🟢 | 🔴 dialog never opened | 🟡 |
| Copy | 🟢 | 🔴 | 🟡 |
| Export and import | 🟢 | 🟢 | 🟢 |
| Versions and Restore | 🟢 | 🔴 | 🟡 |
| Tags and tag filter | 🟢 | 🟢 | 🟢 |
| Edit Selected (bulk) | 🟡 one test | 🟢 tags only | 🟡 |
| Documentation (Markdown) | 🟢 | 🔴 | 🟡 |
| "My Test Cases" variant, value helps | 🟢 | 🟢 | 🟢 |

### Runs

| Feature | Unit | e2e | Status |
|---|---|---|---|
| Run dialog, broker search, advanced settings | 🟢 | 🟢 | 🟢 |
| Default broker | 🟢 | 🔴 | 🟡 |
| Production confirmation | 🟡 one test | 🔴 | 🔴 see 2 |
| Stop, abort, recovery after restart | 🟢 | 🟢 | 🟢 |
| Results and resolved payload | 🟢 | 🟢 | 🟢 |
| Compare runs | 🟢 | 🔴 dialog never opened | 🟡 |
| Trends (last runs, runs per day) | 🟢 | 🔴 | 🟡 |

### Live Subscriber and Saved Messages

| Feature | Unit | e2e | Status |
|---|---|---|---|
| Topic subscriptions, throttling (messages and bytes), idle timeout | 🟢 | 🟡 no message received | 🟢 |
| Browse and consume queues | 🟢 | 🔴 | 🟡 |
| Saved setups | 🟢 | 🟢 | 🟢 |
| Large messages: preview, full Save, Download JSON | 🟢 | 🔴 (checked by hand) | 🟡 |
| Pause, Clear, Filter, Copy, Active Subscriptions | 🔴 | 🔴 | 🔴 |
| Saved Messages: list, filters, delete own, Create Test Case | 🟢 | 🟢 | 🟢 |

The subscriber's browser logic (`MessageBuffer.ts`, `SubscriptionSession.ts`) has no tests at all. An e2e test needs a stand-in broker that delivers messages to the dev server.

### Configuration and admin

| Feature | Unit | e2e | Status |
|---|---|---|---|
| Brokers: create, edit, validation | 🟢 | 🟢 | 🟢 |
| Broker connection test (direct and destination) | 🟢 | 🟢 | 🟢 |
| Global variables | 🟢 | 🟡 list only | 🟢 |
| Number ranges (incl. concurrency) | 🟢 | 🟢 | 🟢 |
| Configuration export and import | 🟢 | 🟢 (not variables) | 🟢 |
| Data Cleanup: preview, delete, history | 🟢 | 🟢 | 🟢 |
| Saved cleanup rules, daily automatic run | 🟡 one test each | 🔴 | 🟡 |
| Audit Log app | 🟢 | 🔴 never opened | 🟡 |
| Roles (Admin, Tester) | 🟢 | 🟢 | 🟢 |

### Other

| Feature | Unit | e2e | Status |
|---|---|---|---|
| AI agent access (MCP, OAuth) | 🟢 | not needed | 🟢 |
| Template engine, faker, number ranges in templates | 🟢 | 🟢 | 🟢 |
| Home, launchpad, navigation | 🟢 | 🟢 | 🟢 |
| Help (rendering, anchors, search) | 🟢 | 🟡 no search | 🟢 |
| Deployment descriptor, version sync, UI5 version | 🟢 | – | 🟢 |

## 5. Known limits for the release notes

- One server instance: a restart or deploy ends live subscriptions and marks running runs FAILED.
- Live view: messages above 512 KB show a preview. The server holds their full payload for Save and Download JSON (64 MB in total, oldest dropped first, lost on restart).
- Each subscription forwards at most 100 messages or 32 MB per second; the rest are skipped and the page says so.
- Test case payloads up to 10 MB. A run result keeps the first 1 MB of what it sent. Editing a multi-MB payload in the browser is slower.
- The audit log is kept 365 days. It is the app's own log, not the SAP Audit Log service.
- Texts are English only.

## 6. How this was checked

- `npm run test:coverage`: 56 suites, 557 tests, all passed. Coverage of `srv/`: 97.9% lines, 95.5% statements, 97.0% functions, 86.3% branches. The UI code is not part of this measurement.
- Full e2e suite run locally with CI settings on 2026-12-02: 70 passed, 1 flaky (see 2).
- `npm audit --omit=dev` for the server and the approuter.
- Code read for every app and service; the open items of `docs/maintenance-review.md`, `docs/admin-cleanup-plan.md` and the archived clean-code review checked against the code; search for `TODO`, `FIXME`, `REVISIT` and `HACK` markers.
- Not checked: the production landscape itself (quota, buildpack, role assignments, destinations), load behaviour with many users, and accessibility.
