import { SubscriberArgs, type SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { h } from "../lib/html-escape"
import { toNumber, formatPrice } from "../lib/format-helpers"

type ReturnRequestedData = {
  return_id: string
  order_id: string
}

export default async function returnRequestedCustomerHandler({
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
        "items.variant.title",
        "items.variant.sku",
        "returns.id",
        "returns.status",
        "returns.created_at",
        "returns.refund_amount",
        "returns.items.item_id",
        "returns.items.quantity",
        "returns.items.note",
      ],
      filters: { id: data.order_id },
    })

    if (!order || !order.email) {
      logger.warn(
        `[Return Requested Customer] Skipping — order ${data.order_id} not found or has no email`
      )
      return
    }

    const ret = ((order as any).returns ?? []).find((r: any) => r.id === data.return_id)
    if (!ret) {
      logger.warn(
        `[Return Requested Customer] Return ${data.return_id} not found on order ${data.order_id}`
      )
      return
    }

    const itemById = new Map<string, any>(
      ((order as any).items ?? []).map((i: any) => [i.id, i])
    )
    const lines = ((ret as any).items ?? []).map((ri: any) => {
      const it = itemById.get(ri.item_id)
      const title = it?.title ?? "Item"
      const variant = it?.variant?.title ? ` - ${it.variant.title}` : ""
      const sku = it?.variant?.sku ? ` (SKU: ${it.variant.sku})` : ""
      return { title: `${title}${variant}${sku}`, qty: toNumber(ri.quantity) || 1 }
    })

    const itemsHtml = lines
      .map(
        (l) => `
      <tr>
        <td style="padding: 12px; border-bottom: 1px solid #eee;">${h(l.title)}</td>
        <td style="padding: 12px; border-bottom: 1px solid #eee; text-align: center;">${l.qty}</td>
      </tr>`
      )
      .join("")

    const refundLine =
      ret.refund_amount != null
        ? `<p>Estimated refund: <strong>${formatPrice(
            toNumber(ret.refund_amount),
            order.currency_code
          )}</strong></p>`
        : ""

    const html = `
      <!DOCTYPE html>
      <html>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="text-align: center; margin-bottom: 20px;">
          <img src="https://carparts.chimkins.com/logo.png" alt="Arrotti Group" style="max-width: 200px; height: auto;" />
        </div>
        <h1 style="color: #007ffd; text-align: center;">Return Request Received</h1>
        <p>We've received your return request for order #${h(
          String(order.display_id || order.id)
        )}. Our team will review it shortly and follow up with shipping instructions and next steps.</p>
        ${refundLine}
        <h2 style="font-size: 18px; border-bottom: 2px solid #007ffd; padding-bottom: 10px;">Items in this return</h2>
        <table style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr style="background-color: #f5f5f5;">
              <th style="padding: 12px; text-align: left;">Item</th>
              <th style="padding: 12px; text-align: center;">Qty</th>
            </tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <p style="margin-top: 24px;">Questions? Contact us at info@arrottigroup.com</p>
        <div style="text-align: center; padding-top: 20px; border-top: 1px solid #eee; color: #999; font-size: 14px;">
          <p>&copy; ${new Date().getFullYear()} Arrotti Group. All rights reserved.</p>
        </div>
      </body>
      </html>`

    const text = `Return Request Received

We've received your return request for order #${order.display_id || order.id}.
Our team will review it shortly and follow up with shipping instructions.

Items:
${lines.map((l) => `- ${l.qty}x ${l.title}`).join("\n")}
${ret.refund_amount != null ? `\nEstimated refund: ${formatPrice(toNumber(ret.refund_amount), order.currency_code)}\n` : ""}
Questions? Contact us at info@arrottigroup.com

© ${new Date().getFullYear()} Arrotti Group. All rights reserved.`

    await notificationModuleService.createNotifications({
      to: order.email,
      channel: "email",
      template: "return-requested-customer",
      data: {
        subject: `Return request received - Order #${order.display_id || order.id}`,
        html,
        text,
      },
    })

    logger.info(
      `[Return Requested Customer] Sent return-requested email to ${order.email} for order ${order.id} (return ${ret.id})`
    )
  } catch (error) {
    logger.error(
      `[Return Requested Customer] Error for return ${data.return_id}: ${(error as Error).message}`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.return_requested",
}
