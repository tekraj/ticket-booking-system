import { pgTable } from "drizzle-orm/pg-core";
import { greetingsColumns } from "./columns";

export const greetings = pgTable("greetings", greetingsColumns);
