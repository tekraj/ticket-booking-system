export const SHARD_OUTBOX_JOBS = ["SEND_TICKETS", "REFUND"] as const;
export type ShardOutboxJob = (typeof SHARD_OUTBOX_JOBS)[number];

export const CATALOG_OUTBOX_JOBS = ["COPY_TO_SHARDS"] as const;
export type CatalogOutboxJob = (typeof CATALOG_OUTBOX_JOBS)[number];
