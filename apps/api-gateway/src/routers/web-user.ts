import { webUserLoginInputSchema } from "@api-gateway/api/user/schemas";
import { loginWebUser, logoutWebUser } from "@api-gateway/api/user/mutations";
import { publicProcedure, router, webUserProcedure } from "@api-gateway/trpc";

export const webUserRouter = router({
  login: publicProcedure
    .input(webUserLoginInputSchema)
    .mutation(({ input }) => loginWebUser(input.name)),
  me: webUserProcedure.query(({ ctx }) => ctx.webUser),
  logout: webUserProcedure.mutation(async ({ ctx }) => {
    await logoutWebUser(ctx.webUser.id);
    return { success: true };
  }),
});
