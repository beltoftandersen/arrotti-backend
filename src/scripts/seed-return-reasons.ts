import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { createReturnReasonsWorkflow } from "@medusajs/core-flows"

const REASONS: Array<{ value: string; label: string; description?: string }> = [
  { value: "defective", label: "Defective" },
  { value: "wrong_fitment", label: "Wrong fitment / does not fit vehicle" },
  { value: "damaged_in_transit", label: "Damaged in transit" },
  { value: "wrong_item_shipped", label: "Wrong item shipped" },
  { value: "no_longer_needed", label: "No longer needed" },
]

export default async function seedReturnReasons({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: existing } = await query.graph({
    entity: "return_reason",
    fields: ["id", "value", "label"],
  })

  const existingValues = new Set((existing ?? []).map((r: any) => r.value))
  const toCreate = REASONS.filter((r) => !existingValues.has(r.value))

  if (toCreate.length === 0) {
    logger.info(
      `[seed-return-reasons] All ${REASONS.length} reasons already exist; nothing to create.`
    )
    return
  }

  logger.info(
    `[seed-return-reasons] Creating ${toCreate.length} return reason(s): ${toCreate
      .map((r) => r.value)
      .join(", ")}`
  )

  const { result } = await createReturnReasonsWorkflow(container).run({
    input: { data: toCreate },
  })

  logger.info(
    `[seed-return-reasons] Created ${result.length} return reason(s).`
  )
}
