/**
 * Bulk-import the "A-" tagged AI image set into Medusa.
 *
 * - Walks /var/www/arrotti/ai-images/extracted/Images Arrotti Group
 * - Groups files by canonical SKU (strip leading whitespace, trailing
 *   "-", "--", " 2", " 3"). Primary view is the file whose stem ==
 *   canonical SKU; other files become alternate views (rank 1, 2, ...).
 * - For each product (resolved by variant SKU exact-match, uppercase):
 *     1. Soft-delete existing image rows whose URL is NOT an "A-" import.
 *     2. Upload each view to S3 at product-images/A-<filename> (HEAD-skip
 *        if the key already exists, so re-runs are idempotent).
 *     3. Insert new image rows in rank order.
 *     4. Update product.thumbnail to the new primary URL.
 *
 * Old S3 objects are intentionally left orphaned (rollback path).
 *
 * Flags:
 *   --dry-run     Print planned actions, write a CSV manifest, no writes.
 *   --limit N     Process at most N products.
 *   --start-at N  Skip the first N products (resume after interrupt).
 *   --product ID  Process only this product id.
 */
import * as fs from "fs"
import * as path from "path"
import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3"
import dotenv from "dotenv"
import { Pool, PoolClient } from "pg"

dotenv.config({ path: path.resolve(__dirname, "../../.env") })

const ROOT = "/var/www/arrotti/ai-images/extracted/Images Arrotti Group"
const S3_PREFIX = "product-images"
const KEY_PREFIX = "A-"

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const DRY_RUN = process.argv.includes("--dry-run")
const LIMIT = parseInt(arg("limit") || "0", 10) || 0
const START_AT = parseInt(arg("start-at") || "0", 10) || 0
const ONLY_PRODUCT = arg("product")

const s3 = new S3Client({
  region: process.env.S3_REGION || "us-east-1",
  endpoint: process.env.S3_ENDPOINT,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID!,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
  },
  forcePathStyle: true,
})
const S3_BUCKET = process.env.S3_BUCKET!
const S3_FILE_URL = process.env.S3_FILE_URL!

const pool = new Pool({ connectionString: process.env.DATABASE_URL })

type View = {
  localPath: string
  baseName: string // sanitized file name used in S3 key (no leading "A-")
  isPrimary: boolean
  rank: number // assigned after sorting
}
type Group = {
  sku: string
  views: View[] // sorted: primary first, alternates by filename
}

function canonicalSku(stem: string): string {
  let s = stem.trim()
  // strip macOS-copy markers like " 2", " 3"
  s = s.replace(/ \d+$/, "")
  // strip trailing view-suffix characters: "-", "--", "-_", etc.
  s = s.replace(/[^A-Za-z0-9]+$/, "")
  return s.toUpperCase()
}

function sanitizeS3Name(name: string): string {
  // S3 keys: drop leading whitespace, replace inner spaces with "_"
  return name.replace(/^\s+/, "").replace(/\s+/g, "_")
}

function buildGroups(): Group[] {
  const buckets = new Map<string, View[]>()
  const brandDirs = fs.readdirSync(ROOT).filter((d) =>
    fs.statSync(path.join(ROOT, d)).isDirectory()
  )
  for (const dir of brandDirs) {
    const full = path.join(ROOT, dir)
    for (const f of fs.readdirSync(full)) {
      if (!f.toLowerCase().endsWith(".png")) continue
      // skip cover-template files
      if (/formato\s+fotos/i.test(f)) continue
      // skip the double-extension glitches
      if (/\.png\.png$/i.test(f)) continue

      const stem = f.slice(0, -4) // drop ".png"
      const sku = canonicalSku(stem)
      // primary if the stem (trimmed + uppercased) exactly equals the canonical SKU
      const trimmed = stem.trim().toUpperCase()
      const isPrimary = trimmed === sku
      const v: View = {
        localPath: path.join(full, f),
        baseName: sanitizeS3Name(f),
        isPrimary,
        rank: -1,
      }
      if (!buckets.has(sku)) buckets.set(sku, [])
      buckets.get(sku)!.push(v)
    }
  }

  const groups: Group[] = []
  for (const [sku, views] of buckets) {
    // sort: primary first, then alternates alphabetically by baseName
    views.sort((a, b) => {
      if (a.isPrimary && !b.isPrimary) return -1
      if (!a.isPrimary && b.isPrimary) return 1
      return a.baseName.localeCompare(b.baseName)
    })
    views.forEach((v, i) => (v.rank = i))
    groups.push({ sku, views })
  }
  groups.sort((a, b) => a.sku.localeCompare(b.sku))
  return groups
}

type Plan = {
  productId: string
  sku: string
  views: Array<{ rank: number; localPath: string; s3Key: string; url: string }>
}

async function buildPlan(groups: Group[]): Promise<{
  plans: Plan[]
  skippedNoMatch: string[]
  skippedDupProduct: Array<{ sku: string; productId: string; keptSku: string }>
}> {
  const skippedNoMatch: string[] = []
  const seenProduct = new Map<string, string>() // productId -> first SKU that claimed it
  const skippedDupProduct: Array<{
    sku: string
    productId: string
    keptSku: string
  }> = []
  const plans: Plan[] = []

  // Bulk lookup: SKU -> product_id
  const skus = groups.map((g) => g.sku)
  const { rows } = await pool.query<{ sku: string; product_id: string }>(
    `SELECT UPPER(sku) AS sku, product_id
       FROM product_variant
      WHERE UPPER(sku) = ANY($1::text[])
        AND deleted_at IS NULL`,
    [skus]
  )
  const skuToProduct = new Map<string, string>()
  for (const r of rows) {
    if (!skuToProduct.has(r.sku)) skuToProduct.set(r.sku, r.product_id)
  }

  for (const g of groups) {
    const pid = skuToProduct.get(g.sku)
    if (!pid) {
      skippedNoMatch.push(g.sku)
      continue
    }
    if (seenProduct.has(pid)) {
      skippedDupProduct.push({
        sku: g.sku,
        productId: pid,
        keptSku: seenProduct.get(pid)!,
      })
      continue
    }
    seenProduct.set(pid, g.sku)
    const views = g.views.map((v) => {
      const s3Key = `${S3_PREFIX}/${KEY_PREFIX}${v.baseName}`
      const url = `${S3_FILE_URL}/${s3Key}`
      return { rank: v.rank, localPath: v.localPath, s3Key, url }
    })
    plans.push({ productId: pid, sku: g.sku, views })
  }
  return { plans, skippedNoMatch, skippedDupProduct }
}

async function s3KeyExists(key: string): Promise<boolean> {
  try {
    await s3.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: key }))
    return true
  } catch {
    return false
  }
}

async function uploadView(localPath: string, s3Key: string): Promise<boolean> {
  if (await s3KeyExists(s3Key)) return false
  const buf = fs.readFileSync(localPath)
  await s3.send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: s3Key,
      Body: buf,
      ContentType: "image/png",
      CacheControl: "public, max-age=31536000",
    })
  )
  return true
}

async function applyDbForProduct(c: PoolClient, p: Plan) {
  // 1. Soft-delete existing rows that aren't already "A-" imports
  await c.query(
    `UPDATE image
        SET deleted_at = NOW(), updated_at = NOW()
      WHERE product_id = $1
        AND deleted_at IS NULL
        AND url NOT LIKE $2`,
    [p.productId, `%/${S3_PREFIX}/${KEY_PREFIX}%`]
  )

  // 2. Insert new image rows (idempotent: skip if URL already exists)
  for (const v of p.views) {
    await c.query(
      `INSERT INTO image (id, url, product_id, rank, metadata, created_at, updated_at)
       SELECT 'img_' || substr(md5(random()::text), 1, 26),
              $1, $2, $3, '{}', NOW(), NOW()
        WHERE NOT EXISTS (
          SELECT 1 FROM image WHERE product_id = $2 AND url = $1 AND deleted_at IS NULL
        )`,
      [v.url, p.productId, v.rank]
    )
  }

  // 3. Replace thumbnail with the primary URL
  const primary = p.views.find((v) => v.rank === 0)
  if (primary) {
    await c.query(
      `UPDATE product SET thumbnail = $1, updated_at = NOW() WHERE id = $2`,
      [primary.url, p.productId]
    )
  }
}

async function main() {
  console.log("=== AI image bulk import ===")
  console.log(DRY_RUN ? "DRY RUN (no writes)" : "LIVE RUN")
  if (LIMIT) console.log(`limit: ${LIMIT}`)
  if (START_AT) console.log(`start-at: ${START_AT}`)
  if (ONLY_PRODUCT) console.log(`only product: ${ONLY_PRODUCT}`)

  const groups = buildGroups()
  console.log(`\nFile groups: ${groups.length}`)
  const totalViews = groups.reduce((s, g) => s + g.views.length, 0)
  console.log(`Total views: ${totalViews}`)

  const { plans, skippedNoMatch, skippedDupProduct } = await buildPlan(groups)
  console.log(`\nMatched products: ${plans.length}`)
  console.log(`Skipped (no SKU match): ${skippedNoMatch.length}`)
  console.log(`Skipped (duplicate product): ${skippedDupProduct.length}`)
  if (skippedNoMatch.length) {
    console.log(`  Unmatched SKUs: ${skippedNoMatch.slice(0, 30).join(", ")}${skippedNoMatch.length > 30 ? " ..." : ""}`)
  }
  if (skippedDupProduct.length) {
    for (const d of skippedDupProduct) {
      console.log(`  dup: ${d.sku} -> product ${d.productId} (kept ${d.keptSku})`)
    }
  }

  // Write manifest CSV for dry-run review
  const manifestPath = "/tmp/ai-images-import-plan.csv"
  const lines = ["sku,product_id,rank,s3_key,local_path"]
  for (const p of plans) {
    for (const v of p.views) {
      lines.push(
        `${p.sku},${p.productId},${v.rank},${v.s3Key},${v.localPath.replace(/,/g, "_")}`
      )
    }
  }
  fs.writeFileSync(manifestPath, lines.join("\n"))
  console.log(`\nManifest: ${manifestPath} (${lines.length - 1} rows)`)

  if (DRY_RUN) {
    console.log("\nDry run complete. No changes made.")
    await pool.end()
    return
  }

  let processed = 0
  let uploaded = 0
  let s3Skipped = 0
  let errors = 0
  const total = Math.min(
    plans.length - START_AT,
    LIMIT ? LIMIT : plans.length - START_AT
  )
  const startTs = Date.now()

  for (let i = START_AT; i < plans.length; i++) {
    if (LIMIT && processed >= LIMIT) break
    const p = plans[i]
    if (ONLY_PRODUCT && p.productId !== ONLY_PRODUCT) continue

    const c = await pool.connect()
    try {
      await c.query("BEGIN")
      for (const v of p.views) {
        const did = await uploadView(v.localPath, v.s3Key)
        if (did) uploaded++
        else s3Skipped++
      }
      await applyDbForProduct(c, p)
      await c.query("COMMIT")
      processed++
      if (processed % 50 === 0 || processed === total) {
        const elapsed = (Date.now() - startTs) / 1000
        const rate = processed / Math.max(elapsed, 0.001)
        const eta = (total - processed) / Math.max(rate, 0.001)
        console.log(
          `[${processed}/${total}] uploaded:${uploaded} s3-skip:${s3Skipped} err:${errors} ` +
            `rate:${rate.toFixed(1)}/s eta:${Math.round(eta)}s`
        )
      }
    } catch (err: any) {
      await c.query("ROLLBACK").catch(() => {})
      errors++
      console.error(`  ERROR ${p.sku} (${p.productId}): ${err.message}`)
    } finally {
      c.release()
    }
  }

  console.log("\n=== Done ===")
  console.log(`Products processed: ${processed}`)
  console.log(`S3 uploads:         ${uploaded}`)
  console.log(`S3 already-present: ${s3Skipped}`)
  console.log(`Errors:             ${errors}`)
  console.log(
    `\nReminder: run 'npm run reindex' to refresh Meilisearch with new thumbnails.`
  )
  await pool.end()
}

main().catch((err) => {
  console.error("Fatal:", err)
  process.exit(1)
})
