# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

GeauxPlans is a full-stack estate planning and business formation application with:
- **Frontend**: React 19 + TypeScript (port 3000)
- **Backend**: Node.js/Express (port 5000)
- **Database**: SQLite via sql.js

## Commands

### Backend (geauxplans-backend/)
```bash
npm run dev          # Start dev server with hot reload
npm start            # Start production server
npm run db:init      # Initialize database schema
npm run db:seed      # Seed database with sample data
```

### Frontend (geauxplans-react/)
```bash
npm start            # Start React dev server
npm run build        # Create production build
npm test             # Run tests in watch mode
```

## Architecture

### API Communication
- Frontend calls backend at `http://localhost:5000/api`
- Auth tokens stored in localStorage as `gpx_auth_token`
- All authenticated requests include `Authorization: Bearer {token}` header
- Standard response format: `{ success: boolean, data?: T, error?: string }`

### Backend Routes
| Route | Purpose |
|-------|---------|
| `/api/auth` | Register, login, logout, password reset |
| `/api/user` | Profile, addresses, subscription |
| `/api/estate-plans` | Estate plan CRUD and documents |
| `/api/orders` | Order management |
| `/api/cart` | Shopping cart operations |
| `/api/business` | LLC formation, availability checks |
| `/api/submissions` | Form submissions |
| `/api/knackly` | Document generation |

### Frontend State Management
- **AuthContext**: User authentication state, login/logout/register methods
- **CartContext**: Shopping cart state and operations
- Service layer in `src/services/` wraps all API calls with TypeScript types

### Database Access Pattern
```javascript
// sql.js compatible wrapper
const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
const result = db.prepare('INSERT INTO table (col) VALUES (?)').run(value);
```

### Authentication Flow
1. User registers/logs in via `/api/auth`
2. Backend returns JWT token (7-day expiry)
3. Frontend stores token and includes in subsequent requests
4. `authenticate` middleware validates token and sets `req.user`
5. `requireAdmin` middleware checks for admin role

## Key Files

### Backend
- `src/server.js` - Express app entry point
- `src/config/database.js` - SQLite initialization and wrapper
- `src/middleware/auth.js` - JWT auth middleware (authenticate, optionalAuth, requireAdmin)
- `src/routes/*.js` - API endpoint handlers

### Frontend
- `src/App.tsx` - Routes and app structure
- `src/context/AuthContext.tsx` - Authentication state and methods
- `src/context/CartContext.tsx` - Cart state and methods
- `src/services/api.ts` - Base API utilities and token management
- `src/types/index.ts` - TypeScript interfaces

## External Integrations

- **Louisiana SOS API**: LLC name availability checks (configured via LA_SOS_* env vars)
- **Knackly**: Document generation service for estate planning documents
- **WordPress**: Legacy fallback at `geauxplans.com/wp-admin/admin-ajax.php`

## Environment Variables (Backend .env)

```
PORT=5000
JWT_SECRET=<change-in-production>
JWT_EXPIRES_IN=7d
DATABASE_PATH=./database.sqlite
FRONTEND_URL=http://localhost:3000
LA_SOS_API_URL=https://commercialapi.sos.la.gov/api/Commercial/Search
LA_SOS_TOKEN=<api-token>
```

## Code Conventions

### Backend Route Pattern
```javascript
router.post('/resource', authenticate, [validations], async (req, res) => {
  try {
    // Validate, query DB, respond
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, error: 'Message' });
  }
});
```

### Frontend Service Pattern
```typescript
export async function getData(): Promise<ApiResponse<DataType>> {
  return api.get<DataType>('/endpoint');
}
```

### Component Pattern
- Use `useAuth()` and `useCart()` hooks for context access
- Handle loading/error states explicitly
- Type all props and state with TypeScript interfaces

---

## ⚠️ Document Layout Note

`extracted_wordpress/` is **reference-only** — it's a snapshot of the legacy WordPress site, kept for visual comparison. Do NOT edit, search, or use it as the source of truth for the current product. The active app lives in `geauxplans-react/` (frontend) and `geauxplans-backend/` (API).

---

## Current Production Architecture (Vercel + Supabase)

The local-dev section above (Express + SQLite + localhost) describes the **dev workflow only**. Production runs on Vercel with Supabase as the database. Both must stay in sync.

### Three-Tier Service Topology

```
┌─────────────────────────────────────────────────────────────────┐
│ Frontend: geauxplans-react                                      │
│ URL:      geauxplans.com / geauxplans-react-*.vercel.app        │
│ Account:  technologytheuslawoffices-4614 (team geaux-ventures)  │
│ Path:     C:\Users\Arman\Documents\Geauxplans\geauxplans-react │
│ Env:      REACT_APP_API_URL → geauxplans-backend.vercel.app     │
└──────────────────────┬──────────────────────────────────────────┘
                       │ /api/submissions, /api/auth, /api/cart
                       ▼
┌─────────────────────────────────────────────────────────────────┐
│ Backend: geauxplans-backend                                     │
│ URL:      geauxplans-backend.vercel.app                         │
│ Account:  technologytheuslawoffices-4614 (team geaux-ventures)  │
│ Path:     C:\Users\Arman\Documents\Geauxplans\geauxplans-backend│
│ Storage:  Supabase (auth, form submissions, orders)             │
│ Drafting: in-process (src/services/localDocgen.js) — default    │
│ Env:      SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, JWT_SECRET   │
│           DOC_ENGINE (unset = local), DOCTOOLS_URL              │
└──────────────────────┬──────────────────────────────────────────┘
                       │ only when DOC_ENGINE=doctools:
                       │ /api/poa/generate, /api/estate/generate
                       ▼
┌─────────────────────────────────────────────────────────────────┐
│ Doc-Tools: GeauxDrafterPrivate  (fallback, not the live path)   │
│ URL:      doc-tools-geaux-ventures.vercel.app  (DOCTOOLS_URL)   │
│ Account:  zularjob-3870 (team geaux-counsel)                    │
│ Path:     C:\Users\Arman\Documents\GeauxDrafterPrivate         │
│ Role:     Knackly schema mapping → DOCX generation → PDF        │
│ Docs:     C:\Users\Arman\Documents\GeauxDrafterPrivate\CLAUDE.md│
└─────────────────────────────────────────────────────────────────┘
```

**`geauxplans-backend-sooty.vercel.app` is a stale alias.** It still answers
`/api/health`, but it is pinned to an old deployment and does not have current
code. The frontend points at `geauxplans-backend.vercel.app`; use that. To tell
them apart quickly, `GET /api/submissions/test-keap` is public on current code
and returns `Access denied` on the stale one.

### CRITICAL: Vercel Account per Project

| Project | Account | Team | Verify with |
|---------|---------|------|-------------|
| `geauxplans-react` | `technologytheuslawoffices-4614` | `geaux-ventures` | `cd geauxplans-react && npx vercel whoami` |
| `geauxplans-backend` | `technologytheuslawoffices-4614` | `geaux-ventures` | `cd geauxplans-backend && npx vercel whoami` |
| `doc-tools` (separate repo) | `zularjob-3870` | `geaux-counsel` | `cd ../GeauxDrafterPrivate && npx vercel whoami` |

**ALWAYS** run `npx vercel whoami` before `npx vercel --prod`. Wrong account = deploy goes to the wrong project.

Both GeauxPlans projects live under the `geaux-ventures` team, not the login's
personal scope, so every Vercel command needs `--scope geaux-ventures` — for
example `npx vercel --prod --scope geaux-ventures` or
`npx vercel env ls production --scope geaux-ventures`. Without it the CLI looks
in the personal scope and reports the project as not found.

### Production Environment Variables

**geauxplans-react (`.env.production`):**
```
REACT_APP_API_URL=https://geauxplans-backend.vercel.app/api
REACT_APP_SUPABASE_URL=<supabase-url>
REACT_APP_SUPABASE_ANON_KEY=<anon-key>
```

**geauxplans-backend (`.env`):**
```
DOC_ENGINE=              # local (default) | doctools | knackly — leave unset
DOCTOOLS_URL=doc-tools-geaux-ventures.vercel.app
SUPABASE_URL=<supabase-url>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
JWT_SECRET=<jwt-secret>
TEMPLATE_ADMIN_EMAILS=   # staff allowed into /admin/templates, comma-separated
ANTHROPIC_API_KEY=       # AI drafter (and the AI attorney/assistant)
CRON_SECRET=             # Vercel Cron auth for /api/cron/*
DRIP_SENDING=            # nurture emails: off (default) | test | on
RESEND_API_KEY=          # nurture email sender
DRIP_FROM=               # "GeauxPlans <hello@geauxplans.com>"
DRIP_MAILING_ADDRESS=    # footer postal address (required to send)
```

### Word template manager

Staff page `/admin/templates` (frontend `pages/admin/TemplateManager.tsx`, API
`/api/doc-templates`, service `services/docTemplates.js`). Upload a new version
of any `data/templates/*.docx` → it is checked against the live version and
saved as a draft → "Make live" makes the engine draft from it (docgen
`setTemplateOverrides`, re-read at most once a minute per instance). History is
kept; the built-in file can always be put back. Storage is GeauxPlans' own
Supabase (`supabase-migrations/011_doc_template_versions.sql`: table
`doc_template_versions`, private bucket `doc-templates`) — no GeauxCounsel link.
Only emails in `TEMPLATE_ADMIN_EMAILS` get in; everyone else gets a 404. The
client interview is untouched.

### AI drafter (law watch)

Full-screen editor at `/admin/template-editor/:name` (`pages/admin/TemplateEditor.tsx`):
Word-like preview, AI chat, change list, version compare, per-template law list,
and a Word redline download (tracked changes + comments). The Word work —
preview model, formatting/field-preserving edits, redline, compare — is
`services/docxModel.js`. Law lists live in `template_law_watch`. A daily Vercel cron
(`vercel.json` → `GET /api/cron/law-watch`, `routes/cron.js`, needs `CRON_SECRET`)
runs `services/lawWatch.js`: it fetches the Louisiana laws in its `WATCH` map
from legis.la.gov (page found once by Claude web search, then fetched directly and
checked against the citation heading), and when a law's text or a template's live
file changed since the last review, Claude (`services/lawDrafterAI.js`,
`claude-opus-5-5`, needs `ANTHROPIC_API_KEY`) proposes whole-paragraph edits.
Edits are **red** when the law check raised them and **yellow** when a person
asked for them with a prompt. Staff accept/reject; only `@theuslawoffices.com`
accounts can "Approve and make live", which writes the accepted edits into a new
version through the normal upload → check → release path. Proposals that change a
paragraph's `{[...]}` fields are refused. Tables: `supabase-migrations/012_law_watch.sql`.

### Law library (knowledge base)

The Louisiana law the AI reads comes only from the Legislature's site,
legis.la.gov, stored in GeauxPlans' own Supabase (`supabase-migrations/015_law_library.sql`,
`services/lawLibrary.js`). A daily cron (`/api/cron/law-library`, 09:00 UTC, before the
law check) crawls for ~4 minutes and resumes where it stopped: it starts from known
article pages and staff-added contents pages, follows law links and probes neighbouring
document ids, keeps only articles in `SCOPE` (Civil Code successions, donations/testaments,
mandate; R.S. 9 Trust Code; R.S. 40:1151 et seq.), one record per article (heading, text,
history note, last act, repealed flag), logs every change in `law_changes` and keeps the
old text. `enrich()` adds a compact header per article (citation, scope, last amendment,
defined terms it uses, what its cross-references cover). Retrieval is keyword-first:
citations in a question are looked up exactly, the rest goes to Postgres full-text
`search_law`; callers get compact hits and fetch full text (`getArticles`/`forAI`) only for
the few they use. The law check reads the library first (no page fetch, no AI web search)
and treats a page with no law on it as the site being down, not the wrong law. Staff page:
`/admin/law-library` (search, changes, Crawl now, add starting pages; `/api/law-library`,
TEMPLATE_ADMIN_EMAILS gate). If legis.la.gov is unreachable a run stops early without
changing anything.

### Following the law's references (guardrails)

The library reads every Louisiana code (C.C., C.C.P., C.E., Ch.C., Constitution, R.S.;
`CODES` in `lawLibrary.js`), keeps C.C.P. successions procedure (2811–3462) in scope, and
fetches laws a stored law refers to — two levels deep at most (`MAX_REF_DEPTH`), stored
with `in_scope = false` and `referenced_by` (`017_law_references.sql`). A law's header
lists the laws it refers to one line each (heading + first sentence), never their own
references. The AI (`lawDrafterAI.js`) must state one claim per proposed change, rely only
on provided laws, and may ask for a missing law only for a claim (`missingLaws` with
claim + paragraph; at most 3 per claim, enforced by `lawRequests`). The library fetches
what it asks for; the template is reviewed again once a law arrives (at most 2 rounds,
`MAX_LAW_ROUNDS`), and that review re-checks every open change (confirmed / revised /
withdrawn, noted in the change's history). Claims still unproven are saved as
`unresolved` for attorney review. The editor shows an "Incomplete law" warning
(`lawCoverage`): laws waiting, unresolved claims, and referenced laws not yet stored.

### Template index (Word templates linked to the law)

`services/templateIndex.js` (`supabase-migrations/016_template_index.sql`) stores every
paragraph of every live Word template as one record (split by Word heading styles,
never mid-clause) with a header: template › headings ¶index, plans, fields used, laws
cited (strict: "La. C.C. art. N", "R.S. t:n" — a will's own "Article 4" is ignored).
`link_template_laws` links each paragraph to its explicit citations plus up to 3
current library articles its words match (keyword OR query, rank ≥ 0.1). The law check
(`lawWatch.js`) sends the AI each law's library header before its text
(`withHeaders`; fingerprints stay on the text), adds a template's linked laws to its
review and to chat/revise (the focused paragraph's links), and reviews a template when a
law linked to its text changed since its last review. The daily law-library cron
re-indexes changed templates and re-links all of them afterwards. Staff: "Index
templates now" and template search on `/admin/law-library`; the editor shows a selected
paragraph's "Related law".

### Interview link

`services/interviewMap.js` measures which interview question fills which catalog
field: it maps a sample submission that answers everything
(`knacklyMapping.transformFormDataToKnackly`), changes one answer at a time and
records what changes, so it follows the mapping with no hand-kept list. Each
template field is then *interview* (a question fills it, for the template's
plans), *rule* (catalog formula/text template/table), *missing* (a catalog
question GeauxPlans never asks) or *unknown*. Uses:
- The editor's **Interview** panel lists them.
- The upload check (`docTemplates.checkTemplate(buffer, current, name)`) refuses a
  version that **adds** a field no question or rule fills (it would print blank).
- AI edits keep every existing field in order and may add plain fields (no
  if/list). A new field nothing fills is kept but flagged `needs_question`
  (`013_law_edit_needs_question.sql`) and can't be accepted.
- `GET /api/doc-templates/interview-map` downloads the whole map, with each plan's
  questions as a GeauxCounsel `GeauxEngineLayout`, for porting.
When the interview gains a question, add its answer to `sampleForm` in
`interviewMap.js` so the map sees it.

### Interview question lists

The client interview (`pages/POAForm.tsx`) is drawn from JSON:
`geauxplans-react/src/interview/interview.json` (plans and their page order, page
names, step numbering, plan-set answers) and one list per page in
`src/interview/pages/*.json` (questions, wording, conditions, answer paths, starting
answers, blank list entries, effects, checks). `QuestionPage.tsx` draws them;
`engine.ts` holds the rules; `sources.ts` the named tokens, dropdown lists and effects.
`initialFormData` is built from the lists. To change the interview, edit the JSON —
see `src/interview/README.md`. `pages.parity.test.tsx` compares every page with the
old hand-written one (`interview/legacy/`); a deliberate wording change will fail it,
so update the legacy copy (or drop that page's comparison) in the same change.

**Interview Designer** — staff page `/admin/interview-designer`
(`pages/admin/InterviewDesigner.tsx`, API `/api/interview-designer`, service
`services/interviewVersions.js`, table `supabase-migrations/014_interview_versions.sql`,
same `TEMPLATE_ADMIN_EMAILS` gate as the template manager). Edits pages, plans and
page names in a GeauxCounsel-Designer-style layout with a live preview; its Catalog
tab turns a catalog property into a question whose answer is stored at
`catalog.<Property>` and passed straight to the document (`knacklyMapping`
`applyCatalogAnswers`, never overriding a built-in answer). Saves are drafts; "Make
live" serves that version from `GET /api/interview/live`, which the client form
loads before it starts (`interview/live.ts`); "Use built-in lists" goes back to the
JSON shipped with the app.

### Nurture emails (drip engine)

GeauxPlans sends its own nurture emails (`docs/nurture-funnel.md`). Leads, Stripe
and submissions call `emitDripEvent` (`services/dripEvents.js`) →
`services/drip/engine.js` records the event, starts/stops sequences
(`drip/sequences.js`), and sends any step that is due now; a Vercel cron
(`GET /api/cron/drip`, every 15 min) sends the rest, 8 am–8 pm Central where the
step asks for it. Copy is in `drip/templates.js`; sending is Resend
(`drip/mailer.js`). `DRIP_SENDING` = off (default) | test (TEMPLATE_ADMIN_EMAILS
only) | on; also needs `RESEND_API_KEY`, `DRIP_FROM`, `DRIP_MAILING_ADDRESS`.
Late steps (>48 h) are skipped, never sent late. Tables:
`supabase-migrations/018_drip_engine.sql`. Staff page `/admin/email-drips`
(`/api/drip`); public `/unsubscribe?t=` page + one-click unsubscribe header.
Keap still receives the same signals in parallel.

### Submission → Document Generation Flow

1. User completes form in `geauxplans-react`
2. Frontend POSTs form data to backend `/api/submissions`
3. Backend stores submission in Supabase, returns submission ID
4. On the final save the backend checks `services/docPreconditions.js`. A will or
   trust with no named residuary legatee, shares that do not total 100, or (for
   wills) no executor is **refused**, and the response carries
   `documentsBlocked` plus a `blockers` list the UI shows to the client.
5. Otherwise the engine named by `DOC_ENGINE` drafts the documents. The default
   is `local` — `services/localDocgen.js`, in-process, no network call. Only
   `DOC_ENGINE=doctools` reaches out to `DOCTOOLS_URL`.
6. Backend uploads to Supabase storage and returns download URLs
7. Frontend presents download links

`local` is the default because it is the only engine that maps the will and
trust sections of the intake form; doc-tools' `transformFormDataToKnackly`
covers POA/HCPOA/HCD only, so a will-based plan drafted through it comes back
with an unpopulated will.

### Vercel Logging Budget (when debugging)

Vercel truncates request output at **256 log lines**. When investigating doc-tools issues, refer to the budgeted `dlog()` helper pattern documented in `GeauxDrafterPrivate/CLAUDE.md` — do NOT add unconditional `console.log` floods to backend or doc-tools routes.

## Documentation Cross-References

- **doc-tools deep-dive**: `C:\Users\Arman\Documents\GeauxDrafterPrivate\CLAUDE.md`
- **Knackly syntax patterns**: `C:\Users\Arman\Documents\Knackly Training\CLAUDE.md`
- **Deployment accounts table**: `C:\Users\Arman\Documents\Knackly Training\DEPLOYMENT_ACCOUNTS.md`
