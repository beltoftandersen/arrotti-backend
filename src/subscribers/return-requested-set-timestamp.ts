import { SubscriberArgs, type SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

/**
 * Medusa's createCompleteReturnWorkflow (used by the storefront's
 * POST /store/returns) doesn't populate `return.requested_at`. The Admin
 * UI reads that field for its "Request date" tooltip and renders
 * `new Date(null)` → 1970-01-01 when it's missing.
 *
 * This subscriber backs the value into the return as soon as the
 * `order.return_requested` event fires. Idempotent: only writes if
 * `requested_at` is currently null.
 */

type ReturnRequestedData = {
  return_id: string
  order_id: string
}

export default async function returnRequestedSetTimestampHandler({
  event: { data },
  container,
}: SubscriberArgs<ReturnRequestedData>) {
  const logger = container.resolve("logger")
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const orderModule = container.resolve(Modules.ORDER)

  try {
    const { data: returns } = await query.graph({
      entity: "return",
      fields: ["id", "requested_at", "created_at"],
      filters: { id: data.return_id },
    })

    const ret = returns?.[0] as any
    if (!ret) {
      logger.warn(
        `[Return Requested Timestamp] Return ${data.return_id} not found`
      )
      return
    }

    if (ret.requested_at) {
      // Already set — nothing to do.
      return
    }

    const requestedAt =
      ret.created_at ? new Date(ret.created_at) : new Date()

    await orderModule.updateReturns([
      {
        selector: { id: data.return_id },
        data: { requested_at: requestedAt },
      },
    ] as any)

    logger.info(
      `[Return Requested Timestamp] Set requested_at=${requestedAt.toISOString()} on return ${data.return_id}`
    )
  } catch (error) {
    logger.error(
      `[Return Requested Timestamp] Error for return ${data.return_id}: ${(error as Error).message}`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.return_requested",
}
