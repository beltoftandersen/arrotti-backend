import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { createShippingOptionsWorkflow } from "@medusajs/core-flows"

// One-time seed of a return-enabled shipping option for the Orlando local
// delivery zone. Idempotent: skips creation if any return option already
// exists in the target service zone.
const SERVICE_ZONE_ID = "serzo_01KKRCKW2TFGVWMDRSQ8435D64" // Orlando Local Delivery
const SHIPPING_PROFILE_ID = "sp_01KF3BAG57MA0JSTMXXC8P93JJ" // Default Shipping Profile
const PROVIDER_ID = "manual_manual"
const OPTION_NAME = "Free Local Return Drop-off"

export default async function seedReturnShippingOption({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: existing } = await query.graph({
    entity: "shipping_option",
    fields: ["id", "name", "rules.attribute", "rules.value"],
    filters: { service_zone_id: SERVICE_ZONE_ID },
  })

  const alreadyHasReturnOption = (existing ?? []).some((so: any) =>
    (so.rules ?? []).some(
      (r: any) => r.attribute === "is_return" && String(r.value) === "true"
    )
  )

  if (alreadyHasReturnOption) {
    logger.info(
      `[seed-return-shipping-option] Service zone ${SERVICE_ZONE_ID} already has a return option; skipping.`
    )
    return
  }

  logger.info(
    `[seed-return-shipping-option] Creating "${OPTION_NAME}" in zone ${SERVICE_ZONE_ID}…`
  )

  const { result } = await createShippingOptionsWorkflow(container).run({
    input: [
      {
        name: OPTION_NAME,
        service_zone_id: SERVICE_ZONE_ID,
        shipping_profile_id: SHIPPING_PROFILE_ID,
        provider_id: PROVIDER_ID,
        price_type: "flat",
        type: {
          code: "local-return-dropoff",
          label: "Local Return Drop-off",
          description: "Drop off your return at our Orlando warehouse",
        },
        prices: [{ currency_code: "usd", amount: 0 }],
        rules: [
          { attribute: "is_return", operator: "eq", value: "true" },
          { attribute: "enabled_in_store", operator: "eq", value: "true" },
        ],
      },
    ],
  })

  logger.info(
    `[seed-return-shipping-option] Created shipping option ${result?.[0]?.id} (${OPTION_NAME}).`
  )
}
