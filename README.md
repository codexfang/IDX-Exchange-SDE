# IDX Realty Search

A property search application for IDX Exchange listing data. It serves 55,212 real MLS listings (plus 13,433 open-house records) through an Express API and a React front end: filter by city, ZIP, price, beds and baths, sort by price/date/sqft/beds, page through results, open a full property detail view, and save favorites locally.

![Listings page with filters, sort control and property cards](docs/screenshot.png)

---

## Contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Project structure](#project-structure)
- [Local setup from a fresh machine](#local-setup-from-a-fresh-machine)
- [API reference](#api-reference)
- [Database schema](#database-schema)
- [Testing and coverage](#testing-and-coverage)
- [Git workflow](#git-workflow)
- [Known issues](#known-issues)
- [Future improvements](#future-improvements)

---

## Features

- **Search and filter** — city (case-insensitive), 5-digit ZIP, min/max price, minimum beds, minimum baths. All filters combine with `AND`, and the reported total always matches the filtered set.
- **Sorting** — price, listing date, square footage or bed count, ascending or descending, with a stable `id` tie-break so paging never repeats or skips rows.
- **Pagination** — 20 results per page, with an ellipsis-aware page list, disabled Previous/Next at the ends, and a "Showing 41–60 of 55,212" label.
- **Property detail** — full record (126 columns), photo gallery with keyboard-navigable lightbox, map link, and an open-house schedule.
- **Favorites** — saved in `localStorage` via a `useFavorites` hook; no account required.
- **Resilient rendering** — malformed `L_Photos` JSON, missing prices and empty result sets all degrade to sensible placeholders instead of blank screens or crashes.

---

## Tech stack

| Layer | Technology | Version |
| --- | --- | --- |
| Front end | React | 19.3.1 |
| | react-router-dom | 6.30.6 |
| | react-scripts (Create React App) | 5.0.1 |
| | @testing-library/react / jest-dom | 16.3.3 / 6.9.1 |
| | prop-types | 15.8.1 |
| | ESLint (via CRA, `react-app` + `react-app/jest`) | 8.57.1 |
| Back end | Node.js | 22.17.0 (18+ required) |
| | Express | 5.2.1 |
| | mysql2 (promise pool) | 3.24.5 |
| | cors | 2.8.6 |
| | dotenv | 18.0.5 |
| Testing | Jest | 30.5.2 |
| | Supertest | 7.3.1 |
| Database | MySQL (Docker image `mysql:8`, server 8.4.11) | 8.x |
| Tooling | npm | 10.9.2 |
| | Docker Desktop | any recent |

---

## Architecture

```
Browser (React, port 3000)
   │  fetch("/api/...")            ← CRA dev-server proxy
   ▼
Express API (port 5000)
   ├── middleware/requestLogger.js   logs "GET /api/properties 200 3.47ms"
   ├── routes/health.js              GET /api/health
   └── routes/properties.js          GET /api/properties
                                     GET /api/properties/:id
                                     GET /api/properties/:id/openhouses
   │
   ├── propertyQuery.js    validates params, builds the WHERE / ORDER BY
   │                       (whitelisted column names, bound placeholders)
   ▼
mysql2 connection pool ──► MySQL 8 ("rets" database)
```

Two design points worth knowing:

1. **Every user value is a bound placeholder.** The only thing ever interpolated into SQL is a sort column, and only after it passes the whitelist in `propertyQuery.js` — so the `ORDER BY` cannot carry SQL.
2. **The API speaks offsets, not page numbers.** The front end converts page → `offset = (page - 1) * 20`; the API stays generic, and the same `LIMIT ? OFFSET ?` serves every caller.

---

## Project structure

```
idx-realty-search/
├── backend/
│   ├── src/
│   │   ├── app.js                 Express app (no listen — importable in tests)
│   │   ├── server.js              binds the port, loads .env
│   │   ├── db.js                  mysql2 pool from environment variables
│   │   ├── propertyQuery.js       validation + SQL building (pure functions)
│   │   ├── middleware/requestLogger.js
│   │   └── routes/{health,properties}.js
│   ├── tests/                     mocked-pool route and unit tests (npm test)
│   │   └── integration/           live-database tests (npm run test:integration)
│   ├── jest.config.js             default suite + coverage thresholds
│   └── jest.integration.config.js
├── frontend/
│   └── src/
│       ├── api/                   fetch wrapper + ApiError
│       ├── components/            PropertyCard, PropertyFilters, Pagination, …
│       ├── hooks/                 useFavorites
│       ├── pages/                 ListingsPage, PropertyDetailPage, FavoritesPage
│       ├── utils/                 formatting + photo parsing
│       └── setupTests.js
├── db/import.sh                   loads the SQL dumps into the container
├── docs/performance.md            query plans and index measurements
└── .github/pull_request_template.md
```

---

## Local setup from a fresh machine

Nothing here assumes an existing checkout, database or tool installation. Steps 1–3 are one-time.

### 1. Install prerequisites

- **Git** — `git --version`
- **Node.js 18 or newer** (built and tested on 22.17) — `node --version`
- **npm 9+** (ships with Node) — `npm --version`
- **Docker Desktop** — `docker --version`, and make sure the daemon is running (`docker ps` should not error)

### 2. Clone the repository

```bash
git clone https://github.com/codexfang/IDX-Exchange-SDE.git
cd IDX-Exchange-SDE
```

### 3. Start MySQL and load the data

```bash
# Start a MySQL 8 container with the "rets" database
docker run -d \
  --name idx-mysql-local \
  -e MYSQL_ROOT_PASSWORD=retspass123 \
  -e MYSQL_DATABASE=rets \
  -p 3306:3306 \
  mysql:8

# Wait until it answers (takes ~20s on first run)
until docker exec idx-mysql-local mysqladmin ping -uroot -pretspass123 --silent; do
  echo "waiting for MySQL…"; sleep 2
done
```

The schema dumps are **not** in git (they are ~680 MB). Put `rets_property.sql` and `rets_openhouse.sql` in a folder and import them:

```bash
./db/import.sh /path/to/folder/containing/the/sql
```

The script loads both files into the container and prints row counts. A correct import ends with:

```
rets_property    55212
rets_openhouse   13433
```

> If your dumps live somewhere else, any `CREATE TABLE` + `INSERT` for both tables in the `rets` database works — the API only depends on the columns listed under [Database schema](#database-schema).

### 4. Configure and start the backend

```bash
cd backend
npm install
```

Create `backend/.env`:

```ini
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=retspass123
DB_NAME=rets
DB_POOL_SIZE=10
PORT=5000
```

`DB_POOL_SIZE` and `PORT` are optional (`10` and `5000` are the defaults). Then:

```bash
npm run dev          # nodemon; use "npm start" for a plain node process
```

Verify it is up — this is the only endpoint that needs no data:

```bash
curl http://localhost:5000/api/health
# {"status":"ok","database":"connected"}
```

### 5. Configure and start the frontend

In a second terminal:

```bash
cd frontend
npm install
npm start
```

The app opens on <http://localhost:3000>. `package.json` sets `"proxy": "http://localhost:5000"`, so the browser calls `/api/...` on port 3000 and the dev server forwards to the API — no CORS configuration or API URL to set.

### 6. Confirm everything works

1. <http://localhost:3000> lists 20 properties and says "Showing 1-20 of 55,212 properties".
2. Type `Irvine` in **City** → **Search**: the count drops and every card says Irvine.
3. Click any card → the detail page shows photos, facts and (where present) open houses.
4. Click the heart on a card, then **Favorites** in the header → the property is listed. It survives a page reload.

### Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Front end says "Could not reach the server. Is the API running on port 5000?" | Backend not running, crashed, or on another port. Check `npm run dev` output and `PORT`. |
| `curl /api/health` returns `{"status":"error","database":"unreachable"}` | Container not running (`docker start idx-mysql-local`) or the `.env` credentials do not match the container. |
| `ECONNREFUSED 127.0.0.1:3306` in the backend log | MySQL is still starting, or port 3306 is taken by a local MySQL install. |
| Listings load but the count is 0 | Dumps imported into a different database than `DB_NAME`, or the import did not finish. |
| `npm start` fails with `allowedHosts[0] should be a non-empty string` | A known CRA 5 bug when `HOST` is set. Unset `HOST` (binds `0.0.0.0:3000`), or keep `HOST=127.0.0.1` and add `DANGEROUSLY_DISABLE_HOST_CHECK=true`. |
| Port 3000 already in use | `PORT=3001 npm start`. |

---

## API reference

Base URL: `http://localhost:5000/api`. All responses are JSON. Errors are `{ "error": "…" }`, and validation errors add a `details` array of human-readable strings.

### `GET /api/health`

Liveness plus a database round trip (`SELECT 1`).

```bash
curl http://localhost:5000/api/health
```

```json
{ "status": "ok", "database": "connected" }
```

`500` when the pool cannot answer:

```json
{ "status": "error", "database": "unreachable" }
```

### `GET /api/properties`

One page of listings, plus the filtered total.

| Query param | Type | Default | Notes |
| --- | --- | --- | --- |
| `city` | string | — | Case-insensitive, trimmed; 1–100 characters |
| `zipcode` | string | — | Exactly 5 digits |
| `minPrice` | integer | — | `>= 0`, applied to `L_SystemPrice` |
| `maxPrice` | integer | — | Must be `>= minPrice` when both are given |
| `beds` | integer | — | `0–52`; minimum beds (`L_Keyword2 >= ?`) |
| `baths` | decimal | — | `>= 0`; minimum baths (`LM_Dec_3 >= ?`) |
| `limit` | integer | `20` | `1–100` |
| `offset` | integer | `0` | `>= 0`, a row offset — not a page number |
| `sortBy` | string | — | One of `L_SystemPrice`, `ListingContractDate`, `LM_Int2_3`, `L_Keyword2` |
| `sortOrder` | string | `asc` | `asc` or `desc`; requires `sortBy` |

```bash
curl "http://localhost:5000/api/properties?city=Irvine&minPrice=500000&beds=3&sortBy=L_SystemPrice&sortOrder=desc&limit=2"
```

```json
{
  "total": 41,
  "limit": 2,
  "offset": 0,
  "sortBy": "L_SystemPrice",
  "sortOrder": "desc",
  "results": [
    {
      "L_ListingID": "1178585070",
      "L_DisplayId": "OC25001234",
      "L_Address": "12 Sanderling",
      "L_City": "Irvine",
      "L_State": "CA",
      "L_Zip": "92618",
      "L_SystemPrice": 4850000,
      "L_Keyword2": 5,
      "LM_Dec_3": "5.5",
      "LM_Int2_3": 5100,
      "YearBuilt": 2019,
      "LotSizeAcres": "0.21",
      "PhotoCount": 32,
      "L_Photos": "[\"https://cdn.example.com/1.jpg\",\"https://cdn.example.com/2.jpg\"]",
      "LMD_MP_Latitude": "33.652100000000000",
      "LMD_MP_Longitude": "-117.741200000000000",
      "ListingContractDate": "2025-04-02T00:00:00.000Z",
      "L_Status": "Active",
      "StandardStatus": "Active",
      "SubdivisionName": "Great Park",
      "LA1_UserFirstName": "Jane",
      "LA1_UserLastName": "Doe",
      "LO1_OrganizationName": "Example Realty",
      "DaysOnMarket": 41,
      "PropertySubTypeAdditional": "Single Family Residence",
      "StructureType": "House"
    }
  ]
}
```

Invalid parameters return `400` and the database is never queried:

```bash
curl "http://localhost:5000/api/properties?limit=500&zipcode=1"
```

```json
{
  "error": "Invalid query parameters",
  "details": ["limit must be 100 or less", "zipcode must be a 5-digit number"]
}
```

`500` on a database failure:

```json
{ "error": "Internal server error" }
```

> When `sortBy` is used, rows with no value in that column are excluded, so `total` is the number of sortable rows rather than the whole table. See [Known issues](#known-issues).

### `GET /api/properties/:id`

Full record for one listing, with photos parsed into an array.

`id` must be 1–20 digits (the RETS listing id, e.g. `1118422731`) — not the internal `id` column.

```bash
curl http://localhost:5000/api/properties/1118422731
```

```json
{
  "L_ListingID": "1118422731",
  "L_Address": "1461 Laurel Way",
  "L_City": "Beverly Hills",
  "L_State": "CA",
  "L_Zip": "90210",
  "L_SystemPrice": 3950000,
  "L_Keyword2": 4,
  "LM_Dec_3": "5.0",
  "LM_Int2_3": 3677,
  "L_Remarks": "Set behind gates on a private promontory…",
  "L_Photos": "[\"https://cdn.example.com/a.jpg\"]",
  "photoCount": 1,
  "photos": ["https://cdn.example.com/a.jpg"]
}
```

| Status | Body |
| --- | --- |
| `200` | The property, plus `photoCount` and `photos` |
| `400` | `{ "error": "Listing ID must contain only digits" }` (also: required, or 20 digits or fewer) |
| `404` | `{ "error": "Property not found", "message": "No property exists with listing ID 9999999999" }` |
| `500` | `{ "error": "Internal server error" }` |

`photos` is `[]` — never an error — when `L_Photos` is an empty string, `null`, malformed JSON, or a JSON value that is not an array.

### `GET /api/properties/:id/openhouses`

Scheduled open houses for a listing, oldest first.

```bash
curl http://localhost:5000/api/properties/1178585070/openhouses
```

```json
{
  "listingId": "1178585070",
  "count": 2,
  "openHouses": [
    {
      "id": 8841,
      "L_ListingID": "1178585070",
      "L_DisplayId": "OC25001234",
      "OpenHouseDate": "2025-06-14T00:00:00.000Z",
      "OH_StartTime": "13:00:00",
      "OH_EndTime": "16:00:00",
      "OH_StartDate": "2025-06-14T00:00:00.000Z",
      "OH_EndDate": "2025-06-14T00:00:00.000Z",
      "all_data": "{\"OpenHouseDate\":\"2025-06-14\",\"OH_StartTime\":\"13:00:00\"}",
      "updated_date": "2025-06-01T10:00:00.000Z"
    }
  ]
}
```

| Status | Meaning |
| --- | --- |
| `200` | `openHouses` may be empty (`count: 0`) when the property simply has none |
| `400` | Malformed listing id |
| `404` | `{ "error": "Property not found", … }` — the property does not exist, which is different from "has no open houses" |
| `500` | Database failure |

---

## Database schema

Two tables in the `rets` database. They join on the RETS listing id — `rets_property.L_ListingID` → `rets_openhouse.L_ListingID` (a **logical** relationship: the dump does not declare a foreign key, so orphan open houses are possible).

### `rets_property` — 55,212 rows, 126 columns

Primary key: `id` (`int`). `L_ListingID` is the public listing id and is effectively unique.

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | `int` PK | Internal row id; the tie-break for stable pagination |
| `L_ListingID` | `varchar(255)` | RETS listing id used in URLs (`/api/properties/:id`) |
| `L_DisplayId` | `varchar(255)` | MLS display id |
| `L_Address`, `L_City`, `L_State`, `L_Zip` | `varchar` | Postal address; `L_City` is compared with `LOWER(TRIM(...))`, `L_Zip` with `TRIM(...)` |
| `L_SystemPrice` | `int` | List price |
| `L_Keyword2` | `int` | Bedrooms |
| `LM_Dec_3` | `decimal(4,1)` | Bathrooms (allows half baths) |
| `LM_Int2_3` | `int` | Living area (sq ft) |
| `ListingContractDate` | `date` | Date listed |
| `L_Photos` | `longtext` | JSON array of image URLs — **sometimes `""`, `null` or malformed** |
| `PhotoCount` | `int` | Photo count as reported by the feed |
| `LMD_MP_Latitude`, `LMD_MP_Longitude` | `decimal(18,15)` / `decimal(19,15)` | Map coordinates |
| `L_Status`, `StandardStatus` | `varchar` | Listing status shown as the card badge |
| `L_Remarks` | `mediumtext` | Free-text description (full-text indexed) |
| `SubdivisionName`, `YearBuilt`, `DaysOnMarket`, `LotSizeAcres` | mixed | Detail-page facts |

Indexes that the API relies on: `idx_price` and `idx_city_norm_price` (`L_SystemPrice`, `L_SystemPrice`), `idx_L_City`, `idx_L_Zip`/`idx_zip_norm`, `idx_beds` and `idx_beds_baths` (`L_Keyword2`, `LM_Dec_3`), `idx_lcd` (`ListingContractDate`), `idx_lm_int2_3`, `ft_remarks` (full text on `L_Remarks`).

The remaining ~100 columns (agent, office, HOA, appliances, view, lot features, timestamps…) are returned by the detail endpoint but do not affect search. See `docs/performance.md` for the query plans measured against these indexes.

### `rets_openhouse` — 13,433 rows, 13 columns

Primary key: `id` (`int`). Indexed on `L_ListingID` and `OpenHouseDate`.

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | `int` PK | Row id |
| `L_ListingID` | `varchar(255)` | Joins to `rets_property.L_ListingID` |
| `L_DisplayId` | `varchar(255)` | MLS display id |
| `OpenHouseDate` | `date` | Primary sort key |
| `OH_StartTime`, `OH_EndTime` | `time` | Time window (secondary sort key) |
| `OH_StartDate`, `OH_EndDate` | `date` | Multi-day ranges |
| `all_data` | `longtext` | Raw feed payload, returned unparsed |
| `updated_date`, `up_date` | `datetime` / `timestamp` | Bookkeeping |
| `API_OH_StartDate`, `API_OH_EndDate` | `varchar(50)` | Feed-provided display strings |

Rows are returned ordered by `OpenHouseDate ASC, OH_StartTime ASC`.

---

## Testing and coverage

Both suites are self-contained: **no database and no running servers are needed.**

### Backend — `backend/`

```bash
cd backend
npm test              # 6 suites, 111 tests
npm run test:coverage # same, plus a coverage table and 70% thresholds
```

The route tests mock the mysql2 pool with `jest.mock("../src/db")` and drive the real Express app with Supertest, so they assert on the SQL text and the bound parameters as well as the JSON. Covered: `GET /api/properties` (success, defaults, pagination, every filter type, combinations, sorting, ~20 invalid inputs, database failure), `GET /api/properties/:id` (success, photo-parsing edge cases, 400, 404, 500), `GET /api/properties/:id/openhouses` (rows, empty list, 404, 400, 500), `GET /api/health`, the request logger, and the query builder as pure functions.

```bash
npm run test:integration   # optional: live MySQL, asserts against ground-truth SQL
```

The integration suite (`backend/tests/integration/`) is excluded from `npm test` — it needs the seeded database from step 3, so it would fail on a fresh clone. It checks the same routes against real rows: 55,212 total, filter counts compared with `COUNT(*)`, open-house ordering.

Coverage (statements): **98.5%** overall — `routes/properties.js` 100%, `routes/health.js` 100%, `propertyQuery.js` 100%, `middleware/requestLogger.js` 100%. `coverageThreshold` in `jest.config.js` fails the build below 70%.

### Frontend — `frontend/`

```bash
cd frontend
CI=true npm test                    # 17 suites, 166 tests
npm run test:coverage               # same, plus coverage (thresholds enforced)
npm run lint                        # ESLint, zero warnings tolerated
```

Requirements from the checkpoint are covered by `PropertyFilters.test.js` (all six inputs, `onSearch` payload, clear/reset), `Pagination.test.js` (hidden at one page, disabled ends, page clicks, ellipsis, no repeated pages), and `PropertyCard.test.js` (rendered data, click navigates to the detail route, favorites heart).

Coverage (statements): **94.9%** overall — `components/` 96.7%, `pages/` 94.5%, `utils/` 91.4%, `hooks/` 93.5%, `api/` 100%. `coverageThreshold` in `package.json` enforces 70% for each of those directories.

---

## Git workflow

- `main` holds only merge commits; integration happens on `develop`.
- Work lands via short-lived feature branches (`refactor/pages`, `chore/lint-cleanup`, …) merged with `--no-ff`.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/): `feat(scope): …`, `fix(scope): …`, `refactor(scope): …`, `test(scope): …`, `docs(scope): …`, `chore(scope): …`.
- `.github/pull_request_template.md` is used for every pull request.

---

## Known issues

- **`L_Photos` is not consistently JSON.** Hundreds of rows hold `""`, `null`, a truncated array, or non-string entries. Both the API and the front end parse defensively and return `[]`/show "No photo available", but the badge count (`PhotoCount`) can still disagree with the number of usable URLs.
- **Sorting excludes NULL sort values.** `sortBy` adds `<column> IS NOT NULL` to the `WHERE` clause, because a nullable sort key forces MySQL into a filesort; the trade-off is that `total` then counts only rows with that column set (e.g. sqft sorting reports fewer than 55,212).
- **`OFFSET` pagination.** Deep offsets scan and discard rows. Fine at 55k rows (milliseconds with the price index), but it does not scale to millions.
- **No enforced foreign key** between `rets_openhouse.L_ListingID` and `rets_property.L_ListingID`; orphaned open houses would be invisible rather than an error.
- **Backend tests do not touch MySQL.** They verify SQL construction, not that MySQL returns the right rows; that is the job of the optional integration suite.
- **No authentication, rate limiting or caching.** Every request hits the pool, and the API is open to anyone who can reach port 5000.
- **`console.log` for server logging.** Request logs and startup messages go to stdout via `console.log` rather than a leveled logger.
- **Favorites are per-browser.** `localStorage` only — they do not follow the user across devices and are lost when site data is cleared.
- **Create React App is in maintenance mode**, and its dev server rejects a `HOST` value of `127.0.0.1`/`localhost` (the troubleshooting row above is the workaround).
- **Third-party photo URLs** come from the MLS feed; dead or slow hosts show as broken images.
- **The ~680 MB SQL dumps are not in git**, so a new developer must obtain them separately (see step 3).

## Future improvements

- Add cursor/keyset pagination (`WHERE price > last_price`) to replace `OFFSET`.
- Cache hot filter combinations in memory or Redis; the same `city=Irvine` count is recomputed on every keystroke-driven search.
- Full-text search over `L_Remarks` (the `ft_remarks` index already exists but no endpoint uses it).
- Persist favorites server-side with user accounts, and add saved searches / alerts.
- Serve responsive images (`srcset`) and lazy-load the carousel beyond the first photo.
- Replace `console.log` with a leveled logger and structured request ids.
- Add a CI workflow (GitHub Actions) running lint, both test suites and the coverage thresholds on every PR.
- Ship a `docker-compose.yml` so MySQL + API + front end start with one command.
- Consider migrating the front end off CRA to Vite, or adding TypeScript for the API response shapes.

---

## Further documentation

- `docs/performance.md` — `EXPLAIN` output, index choices and the timings behind the sort/pagination decisions.
