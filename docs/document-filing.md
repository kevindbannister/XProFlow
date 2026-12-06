# Document Filing (manual MVP)

Document Filing checks three scan intake folders on a Mac, proposes a client,
document type, date, destination folder and date-first filename for each scan,
and moves a file only after someone approves it in XProFlow.

## Why a local agent

The XProFlow API runs remotely (Docker/AWS) and cannot see Mac folders or reach
a local Ollama. A small companion agent (`filing-agent/`) runs on the Mac:

- it opens **no inbound port**; it polls the API outbound over HTTPS with a
  device credential;
- it reads intake folders, extracts text locally (PDF text layer via
  `pdftotext`, otherwise `tesseract` OCR) and classifies with **local Ollama**
  only (the host is forced to `127.0.0.1`/`localhost`); if Ollama is not
  available it falls back to a local keyword heuristic, never to a cloud model;
- it reports **metadata only** to XProFlow: file name, stream, size, scan date,
  SHA-256 digest, suggested type/client/dates/reference and confidence. Scan
  bytes, OCR text and absolute paths never leave the Mac;
- it moves a file only when XProFlow hands it an item whose approval is
  recorded, re-validating source and destination against the locally
  configured roots on every operation.

```
Browser ──HTTPS──> XProFlow API ──> Supabase (config, devices, jobs, items, audit; RLS by org)
                         ^
Mac agent ──HTTPS poll───┘   (heartbeat, claim jobs, post metadata, post move results)
   ├─ intake roots (Client, Practice: OneDrive/SharePoint sync; Private: local only)
   ├─ local OCR + local Ollama
   └─ destination roots (Clients, Practice, Private = Google Drive for desktop folder)
```

## Workflow

1. A member chooses **Check folders** (Document Filing > Review). A
   `check_folders` job is queued for the paired agent.
2. The agent claims the job, waits for file stability (size and modification
   time unchanged across the check and at least 10 seconds old; partial
   download names are skipped), extracts metadata and posts it.
3. The API applies the firm's rules and stores a proposal per item:
   - **Stream is authoritative.** Client intake → `Clients/<Client>/<Year>/<Area>`;
     Practice intake → `Practice/<Area>/<Year>` (a mentioned client is stored
     as linked metadata only); Private intake → the private destination only.
   - A type that does not allow the item's stream is replaced by that stream's
     general type and flagged.
   - Date follows the type's rule (issue date by default; due/payment dates are
     used only when the rule says so). With no matching date the scan date is
     used and flagged **Scan date used**; with none at all, **Missing date**.
   - Filename: `YYYY-MM-DD - Client or Practice - Document type - Period or reference.ext`
     or `YYYY-MM-DD to YYYY-MM-DD - …` for periods. Extension kept, names
     sanitised.
   - Flags: low confidence, client not matched, destination missing, possible
     duplicate (same SHA-256 already filed), name conflict.
4. The reviewer sees client, type, date and date source, destination, filename
   and confidence; can edit, ask the Mac to open the source, approve, skip or
   retry. Low-confidence items need an explicit "I have checked this".
   Items with a missing date, unmatched client or incomplete destination cannot
   be approved until fixed.
5. Approval is explicit and idempotent (client-generated `approval_id`). The
   agent then moves the file: hard link (atomic, fails rather than overwrite)
   or exclusive copy + hash verify across volumes, then removes the source.
   **Folders are never created**; a missing folder fails the item back to
   review. Results are reported as *Moved locally, sync not confirmed*; sync
   confirmation is a separate state (`synced`) not yet reported by the agent.

The job model has a `mode` column (`manual` | `background`) so a later
background/watch mode can reuse it. This phase has no folder watcher, no
auto-filing and no n8n.

## Data model (`supabase/migrations/20261206120000_add_document_filing.sql`)

| Table | Purpose |
|---|---|
| `filing_settings` | One row per organisation: confidence threshold, practice/private labels, preferred Ollama model name. |
| `filing_document_types` | Editable taxonomy per organisation (seeded on first use): streams, date rule, filename template, destination area, aliases, order, enabled. |
| `filing_client_aliases` | Other names for local client folder names. |
| `filing_devices` | Paired agents: hashed credential, hashed short-lived pairing code, status, last seen, Ollama status, root status (keys/labels only), client folder names. |
| `filing_jobs` | `check_folders` / `open_source` requests and status. |
| `filing_items` | Per-document metadata, proposal, flags, approval and outcome. |
| `filing_audit_events` | Who, when, action, stream, prior filename, final filename, destination key, outcome. No contents. |

RLS is enabled on every table and scoped by `org_id` through
`filing_is_member` / `filing_is_admin` (owners/admins edit configuration).
Private-stream items are visible only to the user who paired the agent.
Device and job writes go through the API only. Credential and pairing hashes
are not selectable by `authenticated`.

## API

Member routes validate the Supabase user and active firm membership on every
request (`api/server/filing/access.js`); configuration changes require owner or
admin. Agent routes require the device bearer token, whose SHA-256 hash is
stored; a device stops working if it is revoked or its pairing user leaves the
firm.

- `GET /api/filing/overview`, `PUT /api/filing/settings`
- `POST|PUT|DELETE /api/filing/types[/:id]`, `POST /api/filing/types/reorder`
- `POST|PUT|DELETE /api/filing/client-aliases[/:id]`
- `POST /api/filing/preview` — filename/destination preview, nothing saved
- `POST /api/filing/devices/pairing-code`, `POST /api/filing/devices/:id/revoke`
- `POST /api/filing/jobs/check`
- `GET /api/filing/items`, `PATCH /api/filing/items/:id`,
  `POST /api/filing/items/:id/{approve,skip,retry,open-source}`
- `GET /api/filing/audit` (owners/admins)
- Agent: `POST /api/filing/agent/{pair,rotate,heartbeat,poll}`,
  `POST /api/filing/agent/jobs/:id/results`,
  `POST /api/filing/agent/items/:id/{move-result,sync}`

Error responses carry codes only; filing logs record request id, path and a
database error code — never contents, OCR text, tokens or pairing secrets.

## Setup

1. Apply the migration (`supabase db push`, or run the SQL in the Supabase SQL editor).
2. Deploy the API and frontend as usual. **No new environment variables** are
   required: device credentials are hashed, not stored, so `ENCRYPTION_KEY` is
   not used by this feature. No Google/Microsoft OAuth changes are needed and
   the Gmail scopes are unchanged; Google Drive and OneDrive are reached only
   through their desktop sync folders on the Mac.
3. On the Mac, follow `filing-agent/README.md`: install Node 20+, `poppler`,
   `tesseract` and Ollama, pull a model, set the six roots, then pair with a
   code from Document Filing > Agent & settings.

## Not done in this phase

- Sync confirmation for OneDrive/Google Drive (the `synced` state and endpoint
  exist; the agent does not yet detect completed upload).
- Background/watch mode and n8n.
- Running the agent as a LaunchAgent (instructions only).
