import { SubscriberArgs, type SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { h } from "../lib/html-escape"
import { toNumber, formatPrice } from "../lib/format-helpers"

type ReturnRequestedData = {
  return_id: string
  order_id: string
}

const ADMIN_RETURN_EMAIL = process.env.ORDER_EMAIL || "orders@arrottigroup.com"

export default async function returnRequestedAdminHandler({
  event: { data },
  container,
}: SubscriberArgs<ReturnRequestedData>) {
  const logger = container.resolve("logger")
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const notificationModuleService = container.resolve("notification")

  try {
    const { data: [order] } = await query.graph({
      entity: "order",
      fields: [
        "id",
        "display_id",
        "email",
        "currency_code",
        "items.id",
        "items.title",
        "items.variant.sku",
        "items.variant.title",
        "returns.id",
        "returns.status",
        "returns.created_at",
        "returns.refund_amount",
        "returns.items.item_id",
        "returns.items.quantity",
        "returns.items.reason_id",
        "returns.items.note",
      ],
      filters: { id: data.order_id },
    })

    if (!order) {
      logger.warn(`[Return Requested Admin] Order ${data.order_id} not found`)
      return
    }

    const ret = ((order as any).returns ?? []).find(
      (r: any) => r.id === data.return_id
    )
    if (!ret) {
      logger.warn(
        `[Return Requested Admin] Return ${data.return_id} not found on order ${data.order_id}`
      )
      return
    }

    const itemById = new Map<string, any>(
      ((order as any).items ?? []).map((i: any) => [i.id, i])
    )
    const rowsHtml = (ret.items ?? [])
      .map((ri: any) => {
        const it = itemById.get(ri.item_id)
        const sku = it?.variant?.sku || "-"
        const title = it?.title ?? "Item"
        const variant = it?.variant?.title ? ` - ${it.variant.title}` : ""
        return `
        <tr>
          <td style="padding: 8px; border: 1px solid #ddd;">${h(sku)}</td>
          <td style="padding: 8px; border: 1px solid #ddd;">${h(title)}${h(variant)}</td>
          <td style="padding: 8px; border: 1px solid #ddd; text-align: center;">${toNumber(
            ri.quantity
          ) || 1}</td>
          <td style="padding: 8px; border: 1px solid #ddd;">${h(
            ri.note || ""
          )}</td>
        </tr>`
      })
      .join("")

    const refundLine =
      ret.refund_amount != null
        ? `<p><strong>Estimated refund:</strong> ${formatPrice(
            toNumber(ret.refund_amount),
            order.currency_code
          )}</p>`
        : ""

    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">New Return Request</h2>
        <p><strong>Order #:</strong> ${h(String(order.display_id || order.id))}</p>
        <p><strong>Customer:</strong> ${h(order.email || "N/A")}</p>
        <p><strong>Return ID:</strong> ${h(ret.id)}</p>
        ${refundLine}
        <h3 style="color: #333;">Returned Items</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr style="background-color: #f5f5f5;">
              <th style="padding: 8px; border: 1px solid #ddd; text-align: left;">SKU</th>
              <th style="padding: 8px; border: 1px solid #ddd; text-align: left;">Product</th>
              <th style="padding: 8px; border: 1px solid #ddd; text-align: center;">Qty</th>
              <th style="padding: 8px; border: 1px solid #ddd; text-align: left;">Note</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <p style="margin-top: 16px;">Manage this return in the <a href="https://arrottigroup.com/admin/orders/${h(
          order.id
        )}">Medusa Admin</a>.</p>
      </div>`

    const text = `New Return Request

Order #: ${order.display_id || order.id}
Customer: ${order.email || "N/A"}
Return ID: ${ret.id}
${
  ret.refund_amount != null
    ? `Estimated refund: ${formatPrice(toNumber(ret.refund_amount), order.currency_code)}\n`
    : ""
}
Items:
${(ret.items ?? [])
  .map((ri: any) => {
    const it = itemById.get(ri.item_id)
    const sku = it?.variant?.sku || "N/A"
    return `- ${toNumber(ri.quantity) || 1}x ${it?.title ?? "Item"} (SKU: ${sku})${ri.note ? ` — ${ri.note}` : ""}`
  })
  .join("\n")}

Manage in Admin: https://arrottigroup.com/admin/orders/${order.id}`

    await notificationModuleService.createNotifications({
      to: ADMIN_RETURN_EMAIL,
      channel: "email",
      template: "return-requested-admin",
      data: {
        subject: `Return requested - Order #${order.display_id || order.id}`,
        html,
        text,
      },
    })

    logger.info(
      `[Return Requested Admin] Sent return-requested notification to ${ADMIN_RETURN_EMAIL} for order ${order.id} (return ${ret.id})`
    )
  } catch (error) {
    logger.error(
      `[Return Requested Admin] Error for return ${data.return_id}: ${(error as Error).message}`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.return_requested",
}
