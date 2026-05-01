import { SubscriberArgs, type SubscriberConfig } from "@medusajs/framework"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { h } from "../lib/html-escape"
import { toNumber, formatPrice } from "../lib/format-helpers"

type ReturnReceivedData = {
  return_id: string
  order_id: string
}

export default async function returnReceivedCustomerHandler({
  event: { data },
  container,
}: SubscriberArgs<ReturnReceivedData>) {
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
        "returns.id",
        "returns.status",
        "returns.received_at",
        "returns.refund_amount",
      ],
      filters: { id: data.order_id },
    })

    if (!order || !order.email) {
      logger.warn(
        `[Return Received Customer] Skipping — order ${data.order_id} missing or has no email`
      )
      return
    }

    const ret = ((order as any).returns ?? []).find(
      (r: any) => r.id === data.return_id
    )
    if (!ret) {
      logger.warn(
        `[Return Received Customer] Return ${data.return_id} not found on order ${data.order_id}`
      )
      return
    }

    // Medusa's createCompleteReturnWorkflow emits order.return_received
    // unconditionally at create time (before admin actually receives the
    // items). The same event fires again for real on confirmReceiveReturn.
    // Only send the customer email once the return is genuinely received.
    if (ret.status !== "received" || !ret.received_at) {
      logger.info(
        `[Return Received Customer] Skipping — return ${data.return_id} status=${ret.status} received_at=${ret.received_at} (event fired before admin confirmed receipt)`
      )
      return
    }

    const refundLine =
      ret.refund_amount != null
        ? `<p>Refund amount: <strong>${formatPrice(
            toNumber(ret.refund_amount),
            order.currency_code
          )}</strong>. Refunds typically appear in 5–10 business days.</p>`
        : `<p>Your refund will be processed shortly.</p>`

    const html = `
      <!DOCTYPE html>
      <html>
      <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="text-align: center; margin-bottom: 20px;">
          <img src="https://carparts.chimkins.com/logo.png" alt="Arrotti Group" style="max-width: 200px; height: auto;" />
        </div>
        <h1 style="color: #10b981; text-align: center;">Return Received</h1>
        <p>We've received your return for order #${h(
          String(order.display_id || order.id)
        )}. Thanks for sending it back.</p>
        ${refundLine}
        <p style="margin-top: 24px;">Questions? Contact us at info@arrottigroup.com</p>
        <div style="text-align: center; padding-top: 20px; border-top: 1px solid #eee; color: #999; font-size: 14px;">
          <p>&copy; ${new Date().getFullYear()} Arrotti Group. All rights reserved.</p>
        </div>
      </body>
      </html>`

    const text = `Return Received

We've received your return for order #${order.display_id || order.id}.
${
  ret.refund_amount != null
    ? `Refund amount: ${formatPrice(toNumber(ret.refund_amount), order.currency_code)}. Refunds typically appear in 5-10 business days.`
    : "Your refund will be processed shortly."
}

Questions? Contact us at info@arrottigroup.com

© ${new Date().getFullYear()} Arrotti Group. All rights reserved.`

    await notificationModuleService.createNotifications({
      to: order.email,
      channel: "email",
      template: "return-received-customer",
      data: {
        subject: `Return received - Order #${order.display_id || order.id}`,
        html,
        text,
      },
    })

    logger.info(
      `[Return Received Customer] Sent return-received email to ${order.email} for order ${order.id}`
    )
  } catch (error) {
    logger.error(
      `[Return Received Customer] Error for return ${data.return_id}: ${(error as Error).message}`
    )
  }
}

export const config: SubscriberConfig = {
  event: "order.return_received",
}
