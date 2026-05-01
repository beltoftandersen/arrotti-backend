import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
jest.setTimeout(60 * 1000)

medusaIntegrationTestRunner({
  inApp: true,
  env: {},
  testSuite: ({ api }) => {
    describe("Returns store routes — publishable key middleware", () => {
      it("rejects /store/return-reasons and /store/returns without a publishable API key", async () => {
        const reasonsRes = await api
          .get("/store/return-reasons")
          .catch((e: any) => e.response)
        // Same shape as payment-methods.spec.ts: middleware enforces the
        // publishable key (400) before the handler can return 401.
        expect([400, 401]).toContain(reasonsRes.status)

        const createRes = await api
          .post("/store/returns", {
            order_id: "order_does_not_exist",
            items: [{ id: "item_x", quantity: 1 }],
            return_shipping: { option_id: "so_x" },
          })
          .catch((e: any) => e.response)
        expect([400, 401]).toContain(createRes.status)
      })
    })
  },
})
