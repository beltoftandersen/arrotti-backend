import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"

/**
 * One-off: hard-delete the early test orders (christian1/christian2 test
 * accounts + carolinapereiradesigns). QuickBooks invoices are intentionally
 * NOT touched — per decision, QBO is left as-is even for the paid ones
 * (orders 9, 14, 16).
 *
 * Run: npx medusa exec src/scripts/delete-test-orders.ts
 */
const DISPLAY_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 28]

export default async function deleteTestOrders({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const orderService = container.resolve(Modules.ORDER)
  const knex = container.resolve(ContainerRegistrationKeys.PG_CONNECTION)

  const { data: orders } = await query.graph({
    entity: "order",
    fields: ["id", "display_id"],
    filters: { display_id: DISPLAY_IDS },
  })

  if (!orders.length) {
    logger.info("[delete-test-orders] No matching orders found — nothing to do")
    return
  }

  const ids = orders.map((o: any) => o.id)
  const found = orders.map((o: any) => o.display_id).sort((a: number, b: number) => a - b)
  logger.info(`[delete-test-orders] Deleting ${ids.length} orders (display_ids: ${found.join(", ")})`)

  // Hard-delete orders + order-owned children (items, line items, shipping
  // methods, summary, transactions, adjustments, tax lines) via the module cascade.
  await orderService.deleteOrders(ids)

  // Cross-module link rows referencing these orders are not covered by the order
  // module cascade — remove them so no dangling links remain.
  const linkTables = ["order_payment_collection", "order_fulfillment", "order_promotion", "order_cart"]
  for (const tbl of linkTables) {
    try {
      const n = await knex(tbl).whereIn("order_id", ids).del()
      if (n > 0) logger.info(`[delete-test-orders] Removed ${n} link rows from ${tbl}`)
    } catch (e) {
      logger.warn(`[delete-test-orders] Could not clean ${tbl}: ${(e as Error).message}`)
    }
  }

  logger.info(`[delete-test-orders] Done — deleted ${ids.length} orders`)
}
