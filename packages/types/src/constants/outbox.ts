export enum ShardOutboxJob {
  SendTickets = "SEND_TICKETS",
  Refund = "REFUND",
}

export enum CatalogOutboxJob {
  CopyToShards = "COPY_TO_SHARDS",
}
