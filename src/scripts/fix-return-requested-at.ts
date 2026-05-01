import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

// One-shot back-fill: storefront-created returns landed with
// requested_at = null (Medusa's createCompleteReturnWorkflow doesn't set
// it). The Admin UI then renders `new Date(null)` as 1970-01-01.
//
// Patches every return that has requested_at null by copying created_at
// into it. Idempotent: re-runs are no-ops once all are populated.

export default async function fixReturnRequestedAt({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const orderModule = container.resolve(Modules.ORDER)

  const { data: returns } = await query.graph({
    entity: "return",
    fields: ["id", "requested_at", "created_at"],
  } as any)

  const broken = (returns ?? []).filter((r: any) => !r.requested_at)

  if (broken.length === 0) {
    logger.info(
      `[fix-return-requested-at] No returns with null requested_at; nothing to do.`
    )
    return
  }

  logger.info(
    `[fix-return-requested-at] Patching ${broken.length} return(s)`
  )

  for (const ret of broken) {
    const requestedAt = ret.created_at
      ? new Date(ret.created_at)
      : new Date()

    await orderModule.updateReturns([
      {
        selector: { id: ret.id },
        data: { requested_at: requestedAt },
      },
    ] as any)

    logger.info(
      `[fix-return-requested-at] return ${ret.id} → requested_at=${requestedAt.toISOString()}`
    )
  }

  logger.info(
    `[fix-return-requested-at] Done. Patched ${broken.length} return(s).`
  )
}
