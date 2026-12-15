import { createCatalogEvent } from "@dhoomdhaam/db";
import { adminLoginInputSchema, createEventInputSchema } from "@api-gateway/api/admin/schemas";
import { loginAdmin } from "@api-gateway/api/admin/mutations";
import { listAdminEvents } from "@api-gateway/api/admin/queries";
import { adminProcedure, publicProcedure, router } from "@api-gateway/trpc";

export const adminRouter = router({
  login: publicProcedure.input(adminLoginInputSchema).mutation(({ input }) => loginAdmin(input)),

  listEvents: adminProcedure.query(() => listAdminEvents()),

  createEvent: adminProcedure
    .input(createEventInputSchema)
    .mutation(({ input }) => createCatalogEvent(input)),
});
