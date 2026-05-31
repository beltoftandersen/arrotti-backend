import { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

// Transactional email sends (order confirmations, quotes, wholesale, etc.) are
// persisted to the notification table by the SMTP provider. They never render
// in the admin notification drawer (no title, email channel) but the drawer
// fetches ALL channels, so once enough accumulate the infinite-scroll query
// thrashes (refetches every loaded page) and the drawer "loads and flashes".
// Keep only a rolling window of email-channel rows. Feed notifications (order
// exports) are left untouched.
const RETENTION_DAYS = 7

export default async function pruneNotificationsJob(container: MedusaContainer) {
  const logger = container.resolve("logger") as any
  const knex = container.resolve(ContainerRegistrationKeys.PG_CONNECTION)

  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - RETENTION_DAYS)

  const deleted = await knex("notification")
    .where("channel", "email")
    .where("created_at", "<", cutoff)
    .del()

  if (deleted > 0) {
    logger.info(
      `[prune-notifications] Deleted ${deleted} email notifications older than ${RETENTION_DAYS} days`
    )
  }
}

export const config = {
  name: "prune-notifications",
  // Weekly, Sundays at 03:30 (offset from the daily 03:00 prune jobs).
  schedule: "30 3 * * 0",
}
