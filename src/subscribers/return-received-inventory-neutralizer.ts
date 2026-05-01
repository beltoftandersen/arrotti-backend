import { SubscriberArgs, type SubscriberConfig } from "@medusajs/framework"
import {
  ContainerRegistrationKeys,
  Modules,
} from "@medusajs/framework/utils"

/**
 * Arrotti is a dropshipper. KSI/LKQ supplier feeds are the authoritative
 * source for `stocked_quantity` — they are overwritten daily by
 * `update-stock-prices.ts` and weekly by `import-from-merged.ts`.
 *
 * When a customer returns a part, Medusa core's
 * `confirmReceiveReturnRequestWorkflow` runs `adjustInventoryLevelsStep`
 * which increments `stocked_quantity` by `received_quantity`. That
 * increment would either:
 *   (a) be wiped by tomorrow's 12:10 UTC daily sync, or
 *   (b) corrupt the supplier-driven count between now and then.
 *
 * Returned parts go to Arrotti's Orlando warehouse for inspection /
 * disposition (warranty claim back to KSI/LKQ, write-off, etc.) — they
 * are NOT immediately resold. So the cleanest model is: keep the return
 * record (refund, audit, restock-on-paper), but neutralize the inventory
 * impact by decrementing back what Medusa just incremented.
 *
 * Idempotent: marks `return.metadata.inventory_neutralized = true` after
 * running. If the receive event fires twice for any reason, the second
 * call is a no-op.
 */

type ReturnReceivedData = {
  return_id: string
  order_id: string
}

export default async function returnReceivedInventoryNeutralizerHandler({
  event: { data },
  container,
}: SubscriberArgs<ReturnReceivedData>) {
  const logger = container.resolve("logger")
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const inventoryService = container.resolve(Modules.INVENTORY)
  const orderModule = container.resolve(Modules.ORDER)

  try {
    const { data: returns } = await query.graph({
      entity: "return",
      fields: [
        "id",
        "status",
        "received_at",
        "location_id",
        "metadata",
        "items.item_id",
        "items.received_quantity",
      ],
      filters: { id: data.return_id },
    })

    const ret = returns?.[0] as any
    if (!ret) {
      logger.warn(
        `[Return Inventory Neutralizer] Return ${data.return_id} not found`
      )
      return
    }

    // Medusa's createCompleteReturnWorkflow emits order.return_received
    // unconditionally at create time. Only neutralize after admin
    // genuinely confirms receipt — the inventory increment we want to
    // offset only happens at that point.
    if (ret.status !== "received" || !ret.received_at) {
      logger.info(
        `[Return Inventory Neutralizer] Skipping — return ${data.return_id} status=${ret.status} received_at=${ret.received_at} (event fired before admin confirmed receipt)`
      )
      return
    }

    if (ret.metadata?.inventory_neutralized === true) {
      logger.info(
        `[Return Inventory Neutralizer] Return ${data.return_id} already neutralized; skipping`
      )
      return
    }

    if (!ret.location_id) {
      logger.warn(
        `[Return Inventory Neutralizer] Return ${data.return_id} has no location_id; nothing to undo`
      )
      return
    }

    const items = (ret.items ?? []) as Array<{
      item_id: string
      received_quantity: number | string
    }>

    for (const ri of items) {
      const receivedQty = Number(ri.received_quantity ?? 0) || 0
      if (receivedQty <= 0) continue

      // Walk line item → variant → inventory_item
      const { data: lineItems } = await query.graph({
        entity: "order_line_item",
        fields: [
          "id",
          "variant_id",
          "variant.inventory_items.inventory_item_id",
        ],
        filters: { id: ri.item_id },
      } as any)

      const li = (lineItems ?? [])[0] as any
      const inventoryItemId =
        li?.variant?.inventory_items?.[0]?.inventory_item_id
      if (!inventoryItemId) {
        logger.warn(
          `[Return Inventory Neutralizer] No inventory_item linked to line item ${ri.item_id}; skipping`
        )
        continue
      }

      const levels = await inventoryService.listInventoryLevels({
        inventory_item_id: inventoryItemId,
        location_id: ret.location_id,
      })
      if (!levels.length) {
        logger.warn(
          `[Return Inventory Neutralizer] No inventory level for ${inventoryItemId} at ${ret.location_id}; skipping`
        )
        continue
      }

      const level = levels[0]
      const before = Number((level as any).stocked_quantity ?? 0) || 0
      const after = Math.max(0, before - receivedQty)

      if (after === before) {
        logger.info(
          `[Return Inventory Neutralizer] Variant ${li.variant_id}: stocked_quantity already ${before} at floor; nothing to decrement`
        )
        continue
      }

      await inventoryService.updateInventoryLevels([
        {
          id: level.id,
          inventory_item_id: inventoryItemId,
          location_id: ret.location_id,
          stocked_quantity: after,
        },
      ])

      logger.info(
        `[Return Inventory Neutralizer] Variant ${li.variant_id} stocked_quantity ${before} → ${after} at ${ret.location_id} (offset received_quantity=${receivedQty} from return ${data.return_id})`
      )
    }

    // Mark this return as neutralized so a re-fire is a no-op
    await orderModule.updateReturns([
      {
        selector: { id: data.return_id },
        data: {
          metadata: {
            ...(ret.metadata ?? {}),
            inventory_neutralized: true,
            inventory_neutralized_at: new Date().toISOString(),
          },
        },
      },
    ] as any)
  } catch (error) {
    logger.error(
      `[Return Inventory Neutralizer] Error for return ${data.return_id}: ${(error as Error).message}`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.return_received",
}
