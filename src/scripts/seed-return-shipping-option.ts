import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { createShippingOptionsWorkflow } from "@medusajs/core-flows"

// Idempotent seed of return-enabled shipping options for the Orlando local
// delivery zone. Skips creation per-option if an option of the same name
// already exists in the target service zone.
const SERVICE_ZONE_ID = "serzo_01KKRCKW2TFGVWMDRSQ8435D64" // Orlando Local Delivery
const SHIPPING_PROFILE_ID = "sp_01KF3BAG57MA0JSTMXXC8P93JJ" // Default Shipping Profile
const PROVIDER_ID = "manual_manual"

type ReturnOption = {
  name: string
  type: { code: string; label: string; description: string }
}

const RETURN_OPTIONS: ReturnOption[] = [
  {
    name: "Free Local Return Drop-off",
    type: {
      code: "local-return-dropoff",
      label: "Local Return Drop-off",
      description: "Drop off your return at our Orlando warehouse",
    },
  },
  {
    name: "Free Local Delivery Pickup",
    type: {
      code: "local-return-pickup",
      label: "Local Pickup",
      description:
        "We'll pick up your return from your delivery address (Orlando area)",
    },
  },
]

export default async function seedReturnShippingOptions({
  container,
}: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: existing } = await query.graph({
    entity: "shipping_option",
    fields: ["id", "name"],
    filters: { service_zone_id: SERVICE_ZONE_ID },
  })

  const existingNames = new Set((existing ?? []).map((so: any) => so.name))
  const toCreate = RETURN_OPTIONS.filter((o) => !existingNames.has(o.name))

  if (toCreate.length === 0) {
    logger.info(
      `[seed-return-shipping-options] All ${RETURN_OPTIONS.length} options already exist in zone ${SERVICE_ZONE_ID}; nothing to create.`
    )
    return
  }

  logger.info(
    `[seed-return-shipping-options] Creating ${toCreate.length} option(s): ${toCreate
      .map((o) => o.name)
      .join(", ")}`
  )

  const { result } = await createShippingOptionsWorkflow(container).run({
    input: toCreate.map((o) => ({
      name: o.name,
      service_zone_id: SERVICE_ZONE_ID,
      shipping_profile_id: SHIPPING_PROFILE_ID,
      provider_id: PROVIDER_ID,
      price_type: "flat",
      type: o.type,
      prices: [{ currency_code: "usd", amount: 0 }],
      rules: [
        { attribute: "is_return", operator: "eq", value: "true" },
        { attribute: "enabled_in_store", operator: "eq", value: "true" },
      ],
    })),
  })

  logger.info(
    `[seed-return-shipping-options] Created ${result.length} option(s): ${result
      .map((r: any) => `${r.name} [${r.id}]`)
      .join(", ")}`
  )
}
