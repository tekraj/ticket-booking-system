import { count } from "drizzle-orm";
import { db, greetings } from "@dhoomdhaam/db";

/** Health/demo read query backed by the regional Read DB (`db`). */
export async function getGreetingCount() {
  const [result] = await db.select({ count: count() }).from(greetings);
  return result?.count ?? 0;
}
