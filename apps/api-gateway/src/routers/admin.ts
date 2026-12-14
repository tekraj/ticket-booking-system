import { createCatalogEvent } from "@dhoomdhaam/db";
import { adminLoginInputSchema, createEventInputSchema } from "@dhoomdhaam/types";
import { loginAdmin } from "../api/admin/mutations";
import { listAdminEvents } from "../api/admin/queries";
import { adminProcedure, publicProcedure, router } from "../trpc";

export const adminRouter = router({
  login: publicProcedure.input(adminLoginInputSchema).mutation(({ input }) => loginAdmin(input)),

  listEvents: adminProcedure.query(() => listAdminEvents()),

  createEvent: adminProcedure
    .input(createEventInputSchema)
    .mutation(({ input }) => createCatalogEvent(input)),
});
