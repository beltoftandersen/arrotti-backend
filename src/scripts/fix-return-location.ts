import { ExecArgs } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  Modules,
} from "@medusajs/framework/utils"

// One-shot patch: storefront-created returns landed with location_id = null
// because the storefront didn't pass one in the create-return payload.
// The receive flow then crashes because Medusa needs to know which stock
// location to restock the items into.
//
// This script back-fills location_id on every return that has it null,
// using the order's first fulfillment location (or the only stock location
// in the system, if the order has no shipped fulfillment yet).

export default async function fixReturnLocation({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const orderModule = container.resolve(Modules.ORDER)

  const { data: returns } = await query.graph({
    entity: "return",
    fields: [
      "id",
      "order_id",
      "location_id",
      "status",
    ],
  } as any)

  const broken = (returns ?? []).filter(
    (r: any) => !r.location_id && r.status !== "canceled"
  )

  if (broken.length === 0) {
    logger.info("[fix-return-location] No returns with null location_id; nothing to do.")
    return
  }

  logger.info(
    `[fix-return-location] Found ${broken.length} return(s) with null location_id`
  )

  // Fall back to the only stock location if we have one, else fulfillment-derived.
  const { data: locations } = await query.graph({
    entity: "stock_location",
    fields: ["id", "name"],
  })

  const defaultLocation = (locations ?? [])[0]
  if (!defaultLocation) {
    logger.error("[fix-return-location] No stock locations defined; cannot fix.")
    return
  }

  for (const ret of broken) {
    let locId: string | undefined

    // Prefer the order's first fulfillment location (where it shipped from)
    const { data: orderRows } = await query.graph({
      entity: "order",
      fields: ["id", "fulfillments.location_id"],
      filters: { id: ret.order_id },
    })
    const order = (orderRows ?? [])[0] as any
    locId = order?.fulfillments?.find((f: any) => f.location_id)?.location_id

    // Fallback: the only stock location in the system
    if (!locId) locId = defaultLocation.id

    await orderModule.updateReturns([
      { selector: { id: ret.id }, data: { location_id: locId } },
    ] as any)

    logger.info(
      `[fix-return-location] Set location_id=${locId} on return ${ret.id} (order ${ret.order_id})`
    )
  }

  logger.info(
    `[fix-return-location] Patched ${broken.length} return(s).`
  )
}
