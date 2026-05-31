# OnPart FTP Inventory Export — Design Spec

**Date:** 2026-05-04
**Status:** Draft, awaiting user approval
**Owner:** TBD (Christian)
**Related:** `/var/www/arrotti/OnPart/CLAUDE.md` (upstream contract), `/var/www/arrotti/scripts/PIPELINE.md` (existing daily sync)

## Goal

Push a daily inventory CSV to OnPart's FTP (`ftp://onpartpro.com`) so OnPart's quote network can route body-shop RFQs to Arrotti for any part in our Medusa catalog.

## Scope

- **In scope:** every published Medusa variant with a non-zero sell price.
- **Out of scope (v1):**
  - Per-shop discount tiers (Net = List always for now).
  - A verification poller that confirms OnPart processed the upload (their docs in `/var/www/arrotti/OnPart/` don't expose an API; chase with their support later).
  - Real-time updates / webhooks. Daily push only.

## Decisions Locked During Brainstorm

| # | Question | Answer |
|---|---|---|
| 1 | Pricing semantics | `Net = Medusa retail price` (the `price.amount` value already in the catalog, stored in dollars). `List = Net / 0.60`, rounded to 2 decimals. The 0.60 factor reflects a 40% body-shop discount off MSRP — Net is what the shop pays, List is the insurance-facing MSRP. |
| 2 | Catalog scope | Full Medusa catalog — all published variants, regardless of supplier or category. |
| 3 | `Available` semantics | `Y` if the variant has stock (`sum(inventory_levels.stocked_quantity) > 0`), else `N`. Both are emitted — `N` rows are kept in OnPart's index but inert per their spec, so the history stays intact and a part flips back to `Y` automatically when stock returns. |
| 4a | `PartType` (2-char) | Hardcode `AM` for every row. |
| 4b | `StockNumber` | `"ARROTTI-" + variant.sku` (e.g. `ARROTTI-AC1100127`). Namespaced, unique, human-readable, ≤50 chars. SKUs are non-null for every candidate variant per the existing skip rule. |
| 4c | `YardLocation` | Read from `ONPART_YARD_LOCATION` env var. OnPart has assigned Arrotti's Yard ID as `AGL1`. |
| Wrinkle 1 | `Oem` source | `product.metadata->>'oem'` (the manufacturer OEM, e.g. `04715SZ3306ZZ`). The PartsLink number `variant.sku` goes into `Interchange`, not `Oem` — the two columns are intentionally different per OnPart's spec ("Interchange = HIC or PartsLink interchange Number"). All 33,296 current candidate variants have a populated OEM, but skip defensively if the field is null/empty so we never emit a row that would be rejected upstream. |
| Wrinkle 2 | `vehicleMake/Model/Year/Odo` | Leave blank. Most parts fit dozens of vehicles; OnPart's spec offers no multi-fitment encoding. |
| Image source | `imageURL` | **v2 (2026-05-31):** emit `product.thumbnail` if and only if it is `https://` **and** contains `/product-images/A-` — i.e. the curated AI-image batch uploaded under the `A-` S3-key prefix. Everything else (older KSI jpgs, ad-hoc admin uploads) is left empty. The `A-` URLs are served by Arrotti's public CDN (`api-s3.arrottigroup.com`), so OnPart can reach them from outside the VPC. |

## Non-Goals (explicitly)

- We do **not** read from `ksi_data.import_ready` for this export. Scope = full Medusa catalog, and `import_ready` only knows about KSI/LKQ-sourced rows. Medusa is the single source of truth for what's offered.
- We do **not** decrement `Quantity` per order. OnPart's spec explicitly says they don't deduct from `Quantity` either; field is informational.

## Components

| Component | Path | Purpose |
|---|---|---|
| Export script | `my-medusa-store/src/scripts/export-onpart-inventory.ts` | Query Medusa, build CSV at temp path |
| FTP wrapper | `/var/www/arrotti/scripts/run-onpart-export.sh` | flock, run script, curl FTP upload, alert on failure |
| Cron hook | append to `/var/www/arrotti/scripts/run-daily-stock-sync.sh` and `run-weekly-full-sync.sh` | Run after Step 5b/5 finishes |
| Logrotate entry | extend `/etc/logrotate.d/arrotti-pipeline` | `/var/log/onpart-export.log` daily, 30-day retention |
| Env vars | `my-medusa-store/.env` | `ONPART_FTP_HOST`, `ONPART_FTP_USER`, `ONPART_FTP_PASS`, `ONPART_YARD_LOCATION` |

## Data Flow

1. Daily wrapper finishes Step 5b at ~12:30 UTC (`update-stock-prices.ts`).
2. Wrapper acquires `/tmp/onpart-export.lock` via `flock`. If held by another export, exit 0 with a log entry — no alert.
3. Wrapper invokes `npx medusa exec ./src/scripts/export-onpart-inventory.ts`.
4. Script paginates published variants in batches of 1000 using Medusa's `query.graph` (eagerly loads `product`, `inventory_items.location_levels`, `prices`). ~78k rows expected.
5. Builds CSV at `/tmp/onpart-inventory.<timestamp>.csv` then atomically `rename()`s to `/tmp/onpart-inventory.csv`.
6. Sanity gates (script-side, before exit 0):
   - row count > 0
   - row count ≥ 80% of last successful run (snapshot in `/var/log/arrotti-row-counts.jsonl`)
7. Wrapper uploads via `curl` (lftp isn't on the host; curl is, supports passive FTP by default, and we drive retries from bash):
   ```
   curl --silent --show-error --fail \
        --connect-timeout 30 --max-time 300 \
        --user "$ONPART_FTP_USER:$ONPART_FTP_PASS" \
        --upload-file /tmp/onpart-inventory.csv \
        "ftp://$ONPART_FTP_HOST/inventory.csv"
   ```
   3 retries on failure with 10s / 30s / 60s backoff (driven by the wrapper's retry loop).
8. Wrapper logs: row count, file size, upload duration, end timestamp. Releases lock.

## Column Contract (final)

Header row written byte-exact from `/var/www/arrotti/OnPart/BLANK_FTPTemplate.csv`. Any deviation breaks OnPart's parser.

| # | Column | Source / Rule |
|---|---|---|
| 1 | Oem | `product.metadata->>'oem'`. Strip commas. Skip variant if null/empty. |
| 2 | StockNumber | `"ARROTTI-" + variant.sku` (e.g. `ARROTTI-AC1100127`). |
| 3 | Net | `price.amount` from the variant's USD price set (Arrotti is single-region/single-currency). The DB stores amount in **dollars** (not cents) — sample row from `price` shows `amount = 137.451875` for a $137.45 part — so the formatter is `Number(amount).toFixed(2)`, **not** `/100`. Variants with `amount` null or `≤ 0` are skipped, not exported with $0. |
| 4 | List | `(Net / 0.60).toFixed(2)`. Compute against the raw `price.amount` (pre-rounding) so we don't lose sub-cent precision on the input before dividing. Always emits two decimals. Money 5.2 max is `99999.99` — if List ever overflows (would require Net > $59,999.99), the row is skipped with a warn-log. |
| 5 | PartType | `"AM"`. |
| 6 | Description | `${product.title} - ${variant.title}`. Truncate to 500. Strip commas. |
| 7 | Grade | `""`. (Required only for recyclers; we mark everything `AM`.) |
| 8 | YardLocation | `process.env.ONPART_YARD_LOCATION`. Script fails if missing or blank. |
| 9 | Available | `"Y"` if `sum(inventory_levels.stocked_quantity) > 0`, else `"N"`. Same input that feeds the `Quantity` column, so the two stay consistent — a row with `Available=N` always has `Quantity=0`. |
| 10 | Quantity | `sum(inventory_levels.stocked_quantity)` across all locations. |
| 11 | BinLocation | `""`. |
| 12 | Comments | `""`. |
| 13 | Interchange | `variant.sku` (the PartsLink number). No longer a duplicate of Oem. |
| 14 | DaysInStock | `""`. |
| 15 | AssemblyIndicator | `""`. |
| 16 | InsurerProgram | `""`. |
| 17 | IndustryCertification | `""`. |
| 18 | CertificationNumber | `""`. |
| 19 | WarrantyType | `""`. |
| 20 | WarrantyLength | `""`. |
| 21 | WarrantyInformation | `""`. |
| 22 | imageURL | `product.thumbnail` if it starts with `https://` **and** contains `/product-images/A-`; otherwise `""`. Truncate to 4000 chars. Sanitized (commas/newlines stripped). |
| 23 | vehicleMake | `""`. |
| 24 | vehicleModel | `""`. |
| 25 | vehicleYear | `""`. |
| 26 | vehicleOdo | `""`. |

### Encoding rules (apply to every text field before writing)

- Strip every comma (`,`) — OnPart's CSV has no quoting/escaping convention.
- Strip newlines (`\r`, `\n`) — same reason.
- Truncate per OnPart's max-length table (`Description` 500, `Comments` 500, `StockNumber` 50, `Oem` 500, `imageURL` 4000).

## Skip / Fail Rules

| Condition | Behavior |
|---|---|
| Variant has no SKU | Skip variant (do not emit row). |
| Product has no `metadata.oem` (null/empty) | Skip variant. Currently zero variants are affected, but `Oem` is required by OnPart's spec — never emit a row that would be rejected upstream. |
| Variant `price.amount` is 0 or null | Skip variant. |
| Product `status != 'published'`, or not linked to either the B2C or B2B sales channel | Skip variant. |
| `ONPART_YARD_LOCATION` env var missing or empty | Script exits 1, alert via `notify-failure.py`. |
| Final row count = 0 | Script exits 1, alert. |
| Row count drops >20% vs last snapshot | Script exits 1, alert. |
| Write to `/tmp/onpart-inventory.csv` fails | Script exits 1, alert. |
| Wrapper: script exits non-zero | Wrapper alerts via `notify-failure.py`, no FTP upload attempted. |
| Wrapper: all 3 curl retries fail | Wrapper alerts via `notify-failure.py`. |
| Wrapper: lock already held | Wrapper exits 0 with a log entry. No alert. |

## Observability

- `/var/log/onpart-export.log` — `start`, `end`, row count, file size, upload duration. Daily rotation, 30-day retention.
- Append `{ts, rows, bytes}` to `/var/log/onpart-export-rows.jsonl` — a dedicated snapshot file. The existing `/var/log/arrotti-row-counts.jsonl` belongs to `check-row-counts.py` and uses a different schema (`{ts, counts:{table:count}}`); keep them separate.
- `--dry-run` flag on the script: builds the CSV, prints stats, no FTP upload. For first-run inspection and any ad-hoc QA.
- `--sample N` flag on the script: picks N random published variants (default: full catalog when omitted). Combined with `--dry-run`, gives a fast smoke test — e.g. `--dry-run --sample 20` produces a 20-row CSV at `/tmp/onpart-inventory.sample.csv` and skips upload. Random selection uses Postgres `ORDER BY random()` against published variants so each invocation produces a different mix and exercises the encoder against varied data (long titles, missing thumbnails, multi-fitment products, etc.).

## Scheduling

No new cron entry. Hook runs at the **end** of:

- `/var/www/arrotti/scripts/run-daily-stock-sync.sh` (Mon–Sat) — runs after Step 5b succeeds
- `/var/www/arrotti/scripts/run-weekly-full-sync.sh` (Sun) — runs after Step 5 succeeds

Hook is conditional on the upstream sync exiting 0. If the daily/weekly sync fails, the OnPart export does **not** run (we don't want to push a stale or partially-correct file).

## First-Run Plan

1. ~~Get a `YardLocation` ID from OnPart support~~ — **done, value is `AGL1`**. Set `ONPART_YARD_LOCATION=AGL1` in `my-medusa-store/.env`.
2. Add `ONPART_FTP_HOST`, `ONPART_FTP_USER`, `ONPART_FTP_PASS` to `my-medusa-store/.env` (values already in `/var/www/arrotti/OnPart/.env`).
3. **Smoke test**: `npx medusa exec ./src/scripts/export-onpart-inventory.ts --dry-run --sample 20`. Inspect `/tmp/onpart-inventory.sample.csv`: header byte-exact match against `BLANK_FTPTemplate.csv`, all 20 rows have exactly 26 columns, no commas/newlines inside fields, all character limits respected, OEM and Interchange both equal variant SKU, `imageURL` empty for every row, prices > 0, `Available=Y` rows have `Quantity>0` and `Available=N` rows have `Quantity=0`.
4. **Full dry run**: `./run-onpart-export.sh --dry-run`. Confirms the script handles the full ~78k variant volume without OOM and produces a sane row count.
5. Run wrapper without `--dry-run` to push one real file.
6. Email OnPart support: (a) confirm the file imported cleanly, **and** (b) ask them to wire it into their daily auto-pickup. Per OnPart's onboarding email, the auto-pickup is set up after the first real file lands — same email covers both. After this step, subsequent daily uploads are picked up automatically without further notification.
7. Only after confirmation: add the hook into `run-daily-stock-sync.sh` and `run-weekly-full-sync.sh`. (Don't auto-fire bad files.)

## Open Items

- **Verification of OnPart-side ingestion** is manual in v1. If OnPart later publishes an API, add a `verify-onpart-export.py` companion script in the same shape as `verify-medusa-sync.py`.

## Risks

- **Plink ≠ true OEM.** Some OnPart-side body shops may search by manufacturer OEM number (e.g. Toyota part numbers), and our `Oem` column carries the PartsLink/Hollander interchange instead. Mitigation: nothing in v1 — Arrotti's data does not consistently carry the manufacturer OEM. Revisit when supplier data improves.
- **OnPart silent rejection.** OnPart may accept the file but reject individual rows for header / character-limit / encoding violations without surfacing them. Mitigation: dry-run inspection before first upload, manual confirmation with their support after first real upload.
- **78k rows, daily.** File size estimate ~10–15 MB. Should upload in a few seconds over normal links; monitor in the first week and add a `--gzip` mode if OnPart accepts compressed uploads (their spec doesn't say either way).
