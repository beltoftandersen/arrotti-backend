/**
 * One-shot test: upload a single image from the new ai-images batch to S3,
 * create the image row, and set the product thumbnail.
 *
 * Usage:
 *   npx ts-node src/scripts/test-upload-single-image.ts \
 *     --file "/var/www/arrotti/ai-images/extracted/Images Arrotti Group/Images Acura/AC1000213.png" \
 *     --product prod_01KJZ3X4Q0DR7E42G7159Z5X6N \
 *     --sku AC1000213
 */
import * as fs from "fs"
import * as path from "path"
import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3"
import dotenv from "dotenv"
import { Pool } from "pg"

dotenv.config({ path: path.resolve(__dirname, "../../.env") })

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const FILE = arg("file")
const PRODUCT_ID = arg("product")
const SKU = arg("sku")
if (!FILE || !PRODUCT_ID || !SKU) {
  console.error("Usage: --file <path> --product <id> --sku <SKU>")
  process.exit(1)
}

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
const S3_PREFIX = "product-images"

const pool = new Pool({ connectionString: process.env.DATABASE_URL })

async function main() {
  if (!fs.existsSync(FILE!)) throw new Error(`File not found: ${FILE}`)
  const ext = path.extname(FILE!).toLowerCase()
  const contentType =
    ext === ".png" ? "image/png" : ext === ".gif" ? "image/gif" : "image/jpeg"
  const s3Key = `${S3_PREFIX}/${SKU}${ext}`
  const publicUrl = `${S3_FILE_URL}/${s3Key}`
  console.log(`File:     ${FILE}`)
  console.log(`Product:  ${PRODUCT_ID}`)
  console.log(`SKU:      ${SKU}`)
  console.log(`S3 key:   ${s3Key}`)
  console.log(`URL:      ${publicUrl}`)

  let existsOnS3 = false
  try {
    await s3.send(new HeadObjectCommand({ Bucket: S3_BUCKET, Key: s3Key }))
    existsOnS3 = true
  } catch {}
  if (existsOnS3) {
    console.log("\nS3 object already exists — refusing to overwrite. Abort.")
    process.exit(2)
  }

  const buf = fs.readFileSync(FILE!)
  console.log(`\nUploading ${buf.length} bytes to S3...`)
  await s3.send(
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: s3Key,
      Body: buf,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000",
    })
  )
  console.log("  -> uploaded")

  // Insert image row
  await pool.query(
    `INSERT INTO image (id, url, product_id, rank, metadata, created_at, updated_at)
     VALUES (
       'img_' || substr(md5(random()::text), 1, 26),
       $1, $2, 0, '{}', NOW(), NOW()
     )`,
    [publicUrl, PRODUCT_ID]
  )
  console.log("  -> image row inserted")

  // Set thumbnail (only if currently empty to avoid clobbering)
  const { rowCount } = await pool.query(
    `UPDATE product
       SET thumbnail = $1, updated_at = NOW()
     WHERE id = $2 AND (thumbnail IS NULL OR thumbnail = '')`,
    [publicUrl, PRODUCT_ID]
  )
  console.log(
    rowCount
      ? "  -> thumbnail set"
      : "  -> thumbnail NOT changed (already had one)"
  )

  console.log("\nDone. Verify in admin or storefront:")
  console.log(`  ${publicUrl}`)
  await pool.end()
}

main().catch((err) => {
  console.error("Fatal:", err)
  process.exit(1)
})
