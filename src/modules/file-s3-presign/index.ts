import { ModuleProvider, Modules } from "@medusajs/framework/utils"
import S3PresignPublicFileService from "./service"

// Registers under the same provider identifier ("s3", inherited from
// S3FileService), so it's a drop-in replacement for @medusajs/medusa/file-s3.
export default ModuleProvider(Modules.FILE, {
  services: [S3PresignPublicFileService],
})
