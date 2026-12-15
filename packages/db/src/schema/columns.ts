import { sql, type SQL } from "drizzle-orm";
import {
  boolean,
  integer,
  jsonb,
  smallint,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
type JsonObject = { [key: string]: JsonValue };

export const id = () =>
  uuid("id")
    .primaryKey()
    .default(sql`uuidv7()`);

export const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const restrict = { onDelete: "restrict", onUpdate: "restrict" } as const;

export function oneOf(column: AnyPgColumn, values: readonly string[]): SQL {
  const list = values.map((value) => `'${value}'`).join(", ");
  return sql`${column} in (${sql.raw(list)})`;
}

export const literal = (value: number): SQL => sql.raw(String(value));

export const enumLiteral = (value: string): SQL => sql.raw(`'${value.replaceAll("'", "''")}'`);

export const enumValues = <T extends Record<string, string>>(
  values: T,
): [T[keyof T], ...T[keyof T][]] => Object.values(values) as [T[keyof T], ...T[keyof T][]];

export const live = (deletedAt: AnyPgColumn): SQL => sql`${deletedAt} is null`;

export const imageColumns = () => ({
  storageKey: text("storage_key").notNull(),
  altText: text("alt_text").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  sortOrder: smallint("sort_order").notNull().default(0),
  isCover: boolean("is_cover").notNull().default(false),
});

export const outboxColumns = () => ({
  id: id(),
  subjectId: uuid("subject_id").notNull(),
  payload: jsonb("payload").$type<JsonObject>().notNull(),
  sentAt: timestamptz("sent_at"),
  sendAttempts: smallint("send_attempts").notNull().default(0),
  ...timestamps(),
});
