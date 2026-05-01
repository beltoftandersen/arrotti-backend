import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
jest.setTimeout(60 * 1000)

medusaIntegrationTestRunner({
  inApp: true,
  env: {},
  testSuite: ({ api }) => {
    describe("GET /store/return-reasons", () => {
      it("rejects requests without a publishable API key", async () => {
        const res = await api
          .get("/store/return-reasons")
          .catch((e: any) => e.response)

        // Same shape as payment-methods.spec.ts: middleware enforces the
        // publishable key before reaching the handler.
        expect([400, 401]).toContain(res.status)
      })
    })

    describe("POST /store/returns", () => {
      it("rejects requests without a publishable API key", async () => {
        const res = await api
          .post("/store/returns", {
            order_id: "order_does_not_exist",
            items: [{ id: "item_x", quantity: 1 }],
            return_shipping: { option_id: "so_x" },
          })
          .catch((e: any) => e.response)

        expect([400, 401]).toContain(res.status)
      })
    })
  },
})
