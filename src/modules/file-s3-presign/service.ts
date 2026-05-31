import { S3FileService } from "@medusajs/file-s3/dist/services/s3-file"
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { FileTypes } from "@medusajs/framework/types"

type InjectedDependencies = { logger: any }

/**
 * S3 file provider that presigns DOWNLOAD URLs against the public host instead
 * of the internal write endpoint.
 *
 * The stock @medusajs/file-s3 provider uses a single S3 client for both uploads
 * and presigned URLs. That client's endpoint is the internal MinIO address
 * (S3_ENDPOINT = http://127.0.0.1:9000), so presigned download URLs (used by
 * order/product exports) come out pointing at 127.0.0.1:9000 — unreachable from
 * a browser. We can't just change the endpoint because uploads (PUT) must go to
 * the internal MinIO, not the read-only public CDN.
 *
 * Fix: keep uploads on the internal endpoint (base class `client_`), but sign
 * download URLs with a second client whose endpoint is the public host (derived
 * from S3_FILE_URL's origin, e.g. https://api-s3.arrottigroup.com). Verified the
 * CDN forwards presigned GETs and the signature validates against that host.
 */
export default class S3PresignPublicFileService extends S3FileService {
  private downloadClient_: S3Client
  private downloadBucket_: string
  private downloadDuration_: number

  constructor(deps: InjectedDependencies, options: any) {
    super(deps, options)

    const presignEndpoint: string =
      options.presign_endpoint || new URL(options.file_url).origin

    const credentials =
      options.access_key_id && options.secret_access_key
        ? {
            accessKeyId: options.access_key_id,
            secretAccessKey: options.secret_access_key,
          }
        : undefined

    this.downloadClient_ = new S3Client({
      credentials,
      region: options.region,
      endpoint: presignEndpoint,
      // Preserve forcePathStyle (and any other client config) so the signed
      // path matches the bucket layout the CDN expects (/<bucket>/<key>).
      ...(options.additional_client_config ?? {}),
    })
    this.downloadBucket_ = options.bucket
    this.downloadDuration_ = options.download_file_duration ?? 60 * 60
  }

  async getPresignedDownloadUrl(
    fileData: FileTypes.ProviderGetFileDTO
  ): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.downloadBucket_,
      Key: `${fileData.fileKey}`,
    })
    return await getSignedUrl(this.downloadClient_, command, {
      expiresIn: this.downloadDuration_,
    })
  }
}
