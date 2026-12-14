import { db, greetings } from "@dhoomdhaam/db";

export async function createGreeting(name: string) {
  const [greeting] = await db
    .insert(greetings)
    .values({ message: `Hello, ${name}!` })
    .returning({ id: greetings.id, message: greetings.message });
  if (!greeting) throw new Error("Greeting insert did not return a row");
  return greeting;
}
