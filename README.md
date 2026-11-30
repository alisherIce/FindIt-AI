# FindIt AI — Campus Lost & Found

A React, TypeScript and Vite lost-and-found application. It supports a local browser demo and a Supabase-backed shared mode for campus communities.

## Live website

https://alisherice.github.io/FindIt-AI/

## Features

- Search reports by name, category, campus, country, location and description; searches ignore letter accents and capitalization.
- Filter by report type, category, country and date, then sort newest first, oldest first or by search relevance.
- Browse the shared report board in pages and load more when needed; filters and search cover reports already loaded.
- Save reports in this browser, or sync saves across browsers for signed-in users when the saved-reports migration is installed.
- See the result count and reset filters without rebuilding the search.
- Email/password registration and sign-in through Supabase Auth when configured.
- Shared report records stored in PostgreSQL.
- Item photos uploaded to Supabase Storage.
- Row-level security: only signed-in report owners can update or resolve their own records.
- Explainable match suggestions use report text, category, campus, mapped distance and report-date proximity.
- Report creation, status resolution and automatically refreshed sessions.
- Private in-app contact requests with the inbox refreshing while the page is open.
- A local-only demo mode remains available as a fallback.

## Languages and accessibility

The interface can be switched between English, Uzbek, Korean and Russian. The selection is remembered in the current browser and applies to navigation, forms, status messages, match explanations, country names, dates and map search results. The main report content is written by community members and stays in the language they entered; the app does not automatically translate user-submitted titles or descriptions. Keyboard users can jump directly to the main content, and the language selector and key controls have accessible labels and focus styles.

## How matching works

The current match suggestions are a deterministic heuristic, not a live AI, computer-vision or machine-learning model. For each report, the app considers active reports of the opposite type (lost versus found), ignores common short words, and scores:

- Same category: 22 points.
- Overlap of meaningful words in the item title and description: up to 35 points using a Jaccard-style overlap ratio.
- Same campus: 12 points; same country: 3 points.
- Shared or identical location text: up to 8 points, depending on overlap.
- Distance between selected map coordinates: up to 15 points for reports within 25 km.
- Time between when the items were lost/found: up to 5 points for reports within 30 days.

Scores are capped at 100. Suggestions below 25 points are hidden; at most five are shown, highest score first. Each suggestion lists the details that contributed to its score. A score is only a lead for people to compare. It does not verify ownership or prove that two reports describe the same item.

When reports share no distinctive item detail, their score stays below the suggestion threshold. Category, location and timing alone cannot surface a possible match.

## Project walkthrough

1. Open the live website and use report tabs, country and date filters, accent-insensitive search and the sort control to narrow the community board.
2. Save a report to revisit it later in this browser, or use Saved reports to filter the board.
3. Choose “This looks like mine” on an active report to see ranked opposite-type suggestions and the reasons each suggestion matched.
4. In cloud mode, sign in to submit a report, mark your own report resolved, or send a private contact request to another report owner.
5. Without cloud configuration, the app uses sample reports and browser-local demo accounts; demo data is not shared with other browsers or devices.

Guest saves remain local to the browser. Signed-in saves use the `saved_reports` table and sync across browsers after the migration has been applied; until then, they continue to work locally.

The main interface and matching flow are in `frontend/src/App.tsx`. Supabase REST and session handling are in `frontend/src/lib/supabase.ts`. Database tables, access policies and photo-storage policies are in `supabase/migrations/`.

## Cloud backend

The Supabase project has been provisioned. The base database and contact-request migrations have been applied; the account-synced saved-reports migration is included in this repository and must also be applied to enable cross-device saves.

- Project: `FindIt AI` (Seoul region)
- Database tables: `items`, `item_contact_requests`, and (after applying the new migration) `saved_reports`
- Row-level security: enabled on all tables; saved reports are private to their owner
- Storage bucket: `item-photos`
- Frontend production configuration: `frontend/.env.production`

The browser bundle uses only the Supabase **publishable** key. It is designed to be public; access to records and uploads is enforced by database and storage RLS policies. Never add a Supabase secret/service-role key to the frontend.

**Database setup:** apply `supabase/migrations/202611280002_saved_reports.sql` in the Supabase SQL Editor (or with Supabase CLI migrations). Until it is applied, save requests fall back to this browser and the app displays a notice when cloud sync is unavailable.

**Authentication setup:** in Supabase **Authentication → URL Configuration**, set the Site URL to `https://alisherice.github.io/FindIt-AI/` and add that exact URL to the allowed redirect URLs. This enables email-confirmation links to return to the deployed app.

**Photo privacy:** the `item-photos` bucket is public so report images can be shown to visitors. Upload is restricted to the signed-in user's own folder, but image URLs are publicly retrievable. Do not upload identity documents, private numbers, children's faces, or other sensitive images.

Without a successful cloud connection, the app can still use its browser-only demo mode. Demo reports are not shared between browsers or devices.

## Run locally

Requirements: Node.js 22 or newer.

```bash
cd frontend
npm ci
cp .env.example .env.local
# Fill in VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local
npm run dev
```

## Production build

```bash
cd frontend
npm ci
npm run build
```

The production files are generated in `frontend/dist`.

## Checks

Run the matching behavior checks and production build from `frontend`:

```bash
npm test
npm run build
```

The focused matching tests use Node's built-in test runner, so they do not add a separate test framework dependency.

## Deployment

GitHub Actions tests and builds the frontend, then publishes `frontend/dist` to GitHub Pages on pushes to `main`. Add repository Actions secrets named `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` so the deployed site keeps its shared Supabase features. Production builds stop if either setting is missing. For local builds, copy `.env.example` to `.env.local` and add the same values; never use a Supabase service-role key in the frontend.

## Project structure

```text
FindIt-AI/
├── .github/workflows/deploy.yml
├── supabase/migrations/
│   ├── 202611130001_init.sql
│   ├── 202611130002_performance_rls.sql
│   ├── 202611190001_add_item_coordinates.sql
│   ├── 202611280001_add_occurred_at.sql
│   └── 202611280002_saved_reports.sql
├── frontend/
│   ├── .env.example
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── tsconfig.json
│   ├── tsconfig.node.json
│   ├── vite.config.ts
│   └── src/
│       ├── App.tsx
│       ├── components/
│       │   ├── DateRangePicker.tsx
│       │   └── GoogleMapPicker.tsx
│       ├── lib/
│       │   ├── i18n.ts
│       │   ├── matching.test.mjs
│       │   ├── matching.ts
│       │   └── supabase.ts
│       ├── main.tsx
│       ├── styles.css
│       └── vite-env.d.ts
├── .gitignore
└── README.md
```
