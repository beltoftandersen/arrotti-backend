/**
 * OnPart FTP Inventory Export
 *
 * Builds /tmp/onpart-inventory.csv (or /tmp/onpart-inventory.sample.csv with --sample N)
 * matching OnPart's 26-column FTP template.
 *
 * Spec: docs/superpowers/specs/2026-05-04-onpart-ftp-export-design.md
 * Header authority: /var/www/arrotti/OnPart/BLANK_FTPTemplate.csv
 *
 * Usage:
 *   npx medusa exec ./src/scripts/export-onpart-inventory.ts
 *   npx medusa exec ./src/scripts/export-onpart-inventory.ts -- --dry-run
 *   npx medusa exec ./src/scripts/export-onpart-inventory.ts -- --dry-run --sample 20
 *
 * Exit codes:
 *   0  CSV written successfully (or dry-run completed)
 *   1  Fatal error (missing env, empty result, drop > 20%, write failure)
 */

import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import * as fs from "fs"

// Header byte-exact from /var/www/arrotti/OnPart/BLANK_FTPTemplate.csv.
// Upstream uses CRLF line endings (RFC 4180), so we do too for byte-match.
const HEADER =
  "Oem,StockNumber,Net,List,PartType,Description,Grade,YardLocation,Available,Quantity," +
  "BinLocation,Comments,Interchange,DaysInStock,AssemblyIndicator,InsurerProgram," +
  "IndustryCertification,CertificationNumber,WarrantyType,WarrantyLength,WarrantyInformation," +
  "imageURL,vehicleMake,vehicleModel,vehicleYear,vehicleOdo"
const EOL = "\r\n"

const FINAL_PATH = "/tmp/onpart-inventory.csv"
const SAMPLE_PATH = "/tmp/onpart-inventory.sample.csv"
const ROW_SNAPSHOT = "/var/log/onpart-export-rows.jsonl"
const DROP_THRESHOLD = 0.20 // fail if row count drops > 20% vs last successful run
const LIST_DIVISOR = 0.60   // List = Net / 0.60 (40% body-shop discount off MSRP)
const MONEY_5_2_MAX = 99999.99

// Per OnPart spec — strip commas/newlines, then truncate
const LIMITS = {
  Description: 500,
  Comments: 500,
  StockNumber: 50,
  Oem: 500,
  imageURL: 4000,
}

function sanitize(value: string | null | undefined, maxLen?: number): string {
  if (value === null || value === undefined) return ""
  // OnPart's CSV has no quoting/escaping convention — strip commas and newlines
  let s = String(value).replace(/[,\r\n]+/g, " ").trim()
  if (maxLen && s.length > maxLen) s = s.slice(0, maxLen)
  return s
}

interface VariantRow {
  variant_id: string
  sku: string
  oem: string | null
  variant_title: string | null
  product_title: string
  thumbnail: string | null
  price_amount: string // numeric → string from pg
  qty: string // bigint → string from pg
}

// Only emit URLs from the curated AI-image batch (the "A-" prefix on our
// public CDN). Everything else — older KSI jpgs, ad-hoc admin uploads — is
// left empty per the v1 spec's "trust every URL is HTTPS-reachable" rule.
const AI_IMAGE_MARKER = "/product-images/A-"
function pickImageUrl(thumbnail: string | null | undefined): string {
  const t = (thumbnail || "").trim()
  if (!t.startsWith("https://")) return ""
  if (!t.includes(AI_IMAGE_MARKER)) return ""
  return sanitize(t, LIMITS.imageURL)
}

function parseArgs(args: string[]): { dryRun: boolean; sample: number | null } {
  // The Medusa CLI's yargs swallows `--dry-run`/`--sample` flags as its own
  // unknown options even with `--` separation, so the wrapper passes them via
  // env vars. CLI args are still honored when calling `medusa exec` directly
  // with `-- --dry-run`, but env vars take priority and are the supported path.
  let dryRun = process.env.ONPART_DRY_RUN === "1"
  let sample: number | null = null
  const envSample = parseInt(process.env.ONPART_SAMPLE || "", 10)
  if (Number.isFinite(envSample) && envSample > 0) sample = envSample

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dry-run") dryRun = true
    else if (args[i] === "--sample") {
      const n = parseInt(args[i + 1], 10)
      if (Number.isFinite(n) && n > 0) sample = n
      i++
    }
  }
  return { dryRun, sample }
}

function readLastRowCount(): number | null {
  try {
    const lines = fs.readFileSync(ROW_SNAPSHOT, "utf8").trim().split("\n")
    for (let i = lines.length - 1; i >= 0; i--) {
      const obj = JSON.parse(lines[i])
      if (typeof obj.rows === "number" && obj.rows > 0) return obj.rows
    }
  } catch {
    // file may not exist yet — first run
  }
  return null
}

function appendSnapshot(rows: number, bytes: number): void {
  try {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      rows,
      bytes,
    })
    fs.appendFileSync(ROW_SNAPSHOT, line + "\n")
  } catch (err) {
    // Snapshot is observability — never block the export on this
    console.warn(`Snapshot append failed (non-fatal): ${(err as Error).message}`)
  }
}

export default async function exportOnpartInventory({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const { dryRun, sample } = parseArgs(args || [])

  const yardLocation = (process.env.ONPART_YARD_LOCATION || "").trim()
  if (!yardLocation) {
    logger.error("ONPART_YARD_LOCATION env var is required (expected: AGL1).")
    process.exit(1)
  }

  const startTime = Date.now()
  logger.info("=== OnPart Inventory Export ===")
  logger.info(`  YardLocation: ${yardLocation}`)
  logger.info(`  Mode: ${dryRun ? "dry-run" : "live"}${sample ? ` (sample=${sample})` : ""}`)

  // Use the same connection Medusa uses (raw SQL via the framework's PG client)
  const db = container.resolve("__pg_connection__") as any

  // Single SQL query — gathers price + quantity for every published, USD-priced,
  // sales-channel-linked variant. Aggregates inventory across all locations.
  // Filters:
  //   - product.status = 'published' (not draft/proposed/rejected)
  //   - product linked to at least one sales channel
  //   - variant has SKU
  //   - variant has a USD base price (rules_count = 0, no price list, qty 1)
  //   - all soft-delete tombstones excluded
  const sampleClause = sample ? `ORDER BY random() LIMIT ${sample}` : ""

  const sql =
    "SELECT " +
    "  pv.id                       AS variant_id, " +
    "  pv.sku                      AS sku, " +
    "  p.metadata->>'oem'          AS oem, " +
    "  pv.title                    AS variant_title, " +
    "  p.title                     AS product_title, " +
    "  p.thumbnail                 AS thumbnail, " +
    "  pr.amount                   AS price_amount, " +
    "  COALESCE(SUM(il.stocked_quantity), 0)::bigint AS qty " +
    "FROM product_variant pv " +
    "JOIN product p ON p.id = pv.product_id " +
    "  AND p.deleted_at IS NULL " +
    "  AND p.status = 'published' " +
    "JOIN product_variant_price_set pvps ON pvps.variant_id = pv.id " +
    "  AND pvps.deleted_at IS NULL " +
    "JOIN price pr ON pr.price_set_id = pvps.price_set_id " +
    "  AND pr.currency_code = 'usd' " +
    "  AND pr.deleted_at IS NULL " +
    "  AND pr.rules_count = 0 " +
    "  AND pr.price_list_id IS NULL " +
    "  AND (pr.min_quantity IS NULL OR pr.min_quantity <= 1) " +
    "LEFT JOIN product_variant_inventory_item pvii ON pvii.variant_id = pv.id " +
    "  AND pvii.deleted_at IS NULL " +
    "LEFT JOIN inventory_level il ON il.inventory_item_id = pvii.inventory_item_id " +
    "  AND il.deleted_at IS NULL " +
    "WHERE pv.deleted_at IS NULL " +
    "  AND pv.sku IS NOT NULL AND pv.sku != '' " +
    "  AND pr.amount IS NOT NULL AND pr.amount > 0 " +
    "  AND p.metadata->>'oem' IS NOT NULL " +
    "  AND p.metadata->>'oem' != '' " +
    "  AND EXISTS ( " +
    "    SELECT 1 FROM product_sales_channel psc " +
    "    WHERE psc.product_id = p.id AND psc.deleted_at IS NULL " +
    "  ) " +
    "GROUP BY pv.id, pv.sku, pv.title, p.title, p.thumbnail, pr.amount, p.metadata->>'oem' " +
    sampleClause

  logger.info("  Querying variants...")
  const result = await db.raw(sql)
  const rows: VariantRow[] = result.rows || result
  logger.info(`  Loaded ${rows.length} candidate variants in ${((Date.now() - startTime) / 1000).toFixed(1)}s`)

  if (rows.length === 0) {
    logger.error("Query returned 0 rows — refusing to upload an empty file.")
    process.exit(1)
  }

  // Drift check (skipped for sample mode)
  if (!sample) {
    const last = readLastRowCount()
    if (last !== null) {
      const drop = (last - rows.length) / last
      if (drop > DROP_THRESHOLD) {
        logger.error(
          `Row count dropped ${(drop * 100).toFixed(1)}% (${last} -> ${rows.length}); ` +
          `threshold ${(DROP_THRESHOLD * 100).toFixed(0)}%. Aborting.`
        )
        process.exit(1)
      }
      logger.info(`  Drift check OK (last=${last}, now=${rows.length})`)
    } else {
      logger.info("  No prior snapshot — establishing baseline")
    }
  }

  // Build CSV in memory; ~78k rows × ~150 bytes ≈ 12 MB. Atomic rename at the end.
  const outPath = sample ? SAMPLE_PATH : FINAL_PATH
  const tmpPath = `${outPath}.tmp.${process.pid}`

  // Truncate flag prevents short circuit if a stale tmp exists.
  const fd = fs.openSync(tmpPath, "w")
  try {
    fs.writeSync(fd, HEADER + EOL)

    let inStock = 0
    let outOfStock = 0
    let withImage = 0

    let skippedNoOem = 0
    let skippedListOverflow = 0

    for (const r of rows) {
      // Defensive — the SQL already filters NULL/empty OEMs, but if metadata
      // ever contains a whitespace-only value we still want to drop it.
      const oem = sanitize(r.oem, LIMITS.Oem)
      if (!oem) { skippedNoOem++; continue }

      const interchange = sanitize(r.sku, LIMITS.Oem)              // PartsLink number
      const stockNumber = sanitize(`ARROTTI-${r.sku}`, LIMITS.StockNumber)
      const netRaw = Number(r.price_amount)                        // amount is dollars, not cents
      const listRaw = netRaw / LIST_DIVISOR                         // 40% body-shop discount off MSRP
      if (listRaw > MONEY_5_2_MAX) {
        // OnPart's Money 5.2 caps at 99999.99 — emitting a larger value risks parse failure
        logger.warn(`  Skip variant ${r.sku}: List=${listRaw.toFixed(2)} exceeds Money 5.2 max`)
        skippedListOverflow++
        continue
      }
      const net = netRaw.toFixed(2)
      const list = listRaw.toFixed(2)
      const description = sanitize(
        `${r.product_title || ""}${r.variant_title ? " - " + r.variant_title : ""}`,
        LIMITS.Description
      )
      const qty = Number(r.qty) || 0
      const available = qty > 0 ? "Y" : "N"
      if (qty > 0) inStock++
      else outOfStock++

      const imageURL = pickImageUrl(r.thumbnail)
      if (imageURL) withImage++

      // 26 columns — ALL must be emitted, in order, even when empty.
      const fields = [
        oem,                  // 1  Oem (manufacturer OEM from product.metadata.oem)
        stockNumber,          // 2  StockNumber (ARROTTI-<sku>)
        net,                  // 3  Net (Medusa retail price)
        list,                 // 4  List (Net / 0.60)
        "AM",                 // 5  PartType
        description,          // 6  Description
        "",                   // 7  Grade
        yardLocation,         // 8  YardLocation
        available,            // 9  Available
        String(qty),          // 10 Quantity
        "",                   // 11 BinLocation
        "",                   // 12 Comments
        interchange,          // 13 Interchange (PartsLink number = variant.sku)
        "",                   // 14 DaysInStock
        "",                   // 15 AssemblyIndicator
        "",                   // 16 InsurerProgram
        "",                   // 17 IndustryCertification
        "",                   // 18 CertificationNumber
        "",                   // 19 WarrantyType
        "",                   // 20 WarrantyLength
        "",                   // 21 WarrantyInformation
        imageURL,             // 22 imageURL (curated AI-image batch only — "A-" prefix on S3)
        "",                   // 23 vehicleMake
        "",                   // 24 vehicleModel
        "",                   // 25 vehicleYear
        "",                   // 26 vehicleOdo
      ]
      fs.writeSync(fd, fields.join(",") + EOL)
    }

    if (skippedNoOem > 0) {
      logger.warn(`  Skipped ${skippedNoOem} rows with whitespace-only OEM (SQL filter missed)`)
    }
    if (skippedListOverflow > 0) {
      logger.warn(`  Skipped ${skippedListOverflow} rows with List > Money 5.2 max`)
    }

    fs.fsyncSync(fd)
    fs.closeSync(fd)

    const bytes = fs.statSync(tmpPath).size

    if (dryRun) {
      // In dry-run, leave the tmp file at outPath for inspection but don't pretend
      // it's the production artifact — rename to the .sample/.csv path so the user
      // has a stable name, but skip snapshot append (we don't want a fake row count
      // polluting the drift baseline).
      fs.renameSync(tmpPath, outPath)
      logger.info(`  Dry-run output: ${outPath}`)
      logger.info(`  Rows: ${rows.length} (in-stock: ${inStock}, out-of-stock: ${outOfStock})`)
      logger.info(`  With imageURL: ${withImage}`)
      logger.info(`  Bytes: ${bytes}`)
      logger.info(`  No FTP upload, no snapshot recorded.`)
    } else {
      fs.renameSync(tmpPath, outPath)
      appendSnapshot(rows.length, bytes)
      logger.info(`  Wrote: ${outPath}`)
      logger.info(`  Rows: ${rows.length} (in-stock: ${inStock}, out-of-stock: ${outOfStock})`)
      logger.info(`  With imageURL: ${withImage}`)
      logger.info(`  Bytes: ${bytes}`)
      logger.info(`  Ready for FTP upload by wrapper.`)
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1)
    logger.info(`=== Done in ${elapsed}s ===`)
  } catch (err) {
    // Clean up tmp on failure so the next run isn't tripped up
    try { fs.unlinkSync(tmpPath) } catch { /* ignore */ }
    logger.error(`Export failed: ${(err as Error).message}`)
    process.exit(1)
  }
}
