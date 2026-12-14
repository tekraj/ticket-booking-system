# Dhoomdhaam — Cost Model

> What the architecture in the [README](../../README.md) costs to run, what the resilience part of that bill buys, and where to save. Figures are monthly estimates for sizing decisions, not a quote.

| | |
|---|---|
| **Status** | v1.4 · 2026-12-14, for architecture blueprint v1.4 (cells whose databases are write shards, one read database per region merged from every shard, holds in Redis until checkout with each cell's Redis copied to every region, and failover to the nearest running region) |
| **Prices** | Approximate AWS on-demand list prices (Graviton, US regions), late 2026; check with the AWS Pricing Calculator before budgeting |
| **Excludes** | Payment provider fees (a pass-through of about 2–3% of each sale, far larger than the infrastructure bill), people, taxes and support plans |

---

## 1. Assumptions

| Driver | Assumed | Source |
|---|---|---|
| Topology | 3 regions × 3 AZs, 2 cells per region (6 cells, each with its own write shard); one read database per region holding every shard; each cell's Redis copied to the other two regions; a lost region's cells fail over to the nearest other region, so no region runs only as a standby | [README §3](../../README.md#3-high-level-architecture) |
| Users | ~1M daily, ~3M monthly, ~50k concurrent at peak | [REQUIREMENTS §3](../requirements/REQUIREMENTS.md#3-non-functional-requirements) |
| Bookings | ~1.5M a month (~5% of daily users book), ~3M tickets | Estimate |
| Edge traffic | ~60 TB and ~3B requests a month | Estimate |
| Background jobs | ~3M hold timers and ~1.5M ticket and refund jobs a month, plus per-minute schedules in every cell | Estimate |
| Messages | Tickets e-mailed for every booking; SMS for ~30% who opt in | Estimate |

---

## 2. Monthly estimate (production)

| Area | What's in it | USD / month |
|---|---|---|
| **Aurora PostgreSQL** | Per cell (its write shard): writer + 2 readers (r7g.2xlarge class) and RDS Proxy, and a failover copy with a writer-sized instance in its failover region; per region, one read database that holds every shard (a writer that applies the replication, Serverless v2 readers over 3 AZs, RDS Proxy), sized for all of the region's reads; the catalog database, users included (writer and reader in us-east-1, and a read-only copy in eu-central-1, also its failover copy, and ap-south-1: 1–2k); storage (every read database stores every shard), replicated writes, backups | 36–42k |
| **ElastiCache for Redis** | Per cell: one Global Datastore in cluster mode, 2 shards each with a primary and a replica in its active region, and a read-only copy with the same node type and shard count in each of the other two regions (18 clusters in all); a rate-limit Redis and a Centrifugo Redis per region | 12–15k |
| **EKS compute** | 3 clusters, including Centrifugo (open source, no license fee); nodes sized to lose an AZ without scaling (+50%), plus capacity reserved for the cells each region takes over in a failover | 12–16k |
| **Edge** | CloudFront data and requests, CloudFront Functions, Global Accelerator | 8–12k |
| **Network** | 9 NAT gateways, load balancers, Cloud WAN, inter-region transfer (Redis copies, logical replication, database failover copies) and cross-AZ transfer | 4–6k |
| **Security** | Shield Advanced, WAF Bot Control on booking paths, KMS, Secrets Manager | 4–6k |
| **Recovery control** | ARC routing-control cluster, Route 53 health checks | ~2k |
| **Background jobs** | Lambda, SQS and EventBridge Scheduler: hold timers, sweeper, outbox relay, audits, tickets, refunds | < 0.1k |
| **Identity** | Dhoomdhaam's identity service (on the EKS nodes above), KMS signing of session tokens, SES for sign-up and password e-mails | 1–2k |
| **Messaging** | SES e-mail, SNS SMS | 5–11k |
| **Observability** | Managed Prometheus and Grafana, CloudWatch Logs, tracing, synthetics per cell | 8–12k |
| **Storage and other** | S3 archives and backups, ECR, SQS | ~1k |
| **Total, on-demand** | | **≈ 93–122k** |
| **Total, with commitments** | Savings Plans and reserved Aurora and ElastiCache nodes take 30–40% off those lines | **≈ 76–104k** |
| Staging | Two regions, one cell each, scaled down outside test runs | 10–15k |

**Per booking:** about **$0.06–0.07** in production, or $0.03–0.04 per ticket.

```mermaid
pie showData title Production bill by area (midpoint, USD k)
  "Aurora" : 39
  "EKS compute" : 14
  "Identity" : 1.5
  "Edge" : 10
  "Observability" : 10
  "ElastiCache" : 13.5
  "Messaging" : 8
  "Network" : 5
  "Security" : 5
  "Recovery control" : 2
  "Other" : 1
```

Aurora is about a third of the bill. Messaging and observability together are about another sixth. Both scale with users and are easy to overlook in an infrastructure review.

---

## 3. Cost of resilience

The premium over a single-region, multi-AZ deployment of the same services, and the line of the [availability budget](../../README.md#81-availability) each item pays for:

| Resilience feature | What it buys | USD / month | Scales down? |
|---|---|---|---|
| **Cells** (6 clusters instead of 3) | A failure touches a sixth of bookings; a writer failover costs ≈ 10 s of budget instead of ≈ 60 s | +12–15k | Partly: cells are added with demand, minimum 2 per region |
| **A read database in every region** (every shard merged) | Local browsing of every event, and a second region to confirm sales in when a failover copy can't | +5–9k | Yes: Serverless v2 readers shrink when quiet |
| **Redis copies in every region** (each cell's Redis copied by Global Datastore to the other two regions) | Snapshots, payment-status polls and live seat maps served in the fan's own region; holds survive a region failover | +6–8k | No: a copy must match its primary's node type and shard count |
| **Failover capacity** in each cell's failover region (its failover copy with a writer-sized instance, reserved EKS) | Region failover in ~6 min with nothing to build, and no region kept only as a standby | +8–10k | No |
| **AZ-loss headroom** (+50% compute) | An AZ loss costs ≈ 15 s of budget, not minutes | +4–5k | No |
| **ARC and Route 53 health checks** | Failover without AWS configuration changes | ~2k | No |
| **Second payment provider** | A provider outage costs ≈ 20 s, not the whole outage | No AWS cost; a second integration and its contract | — |
| **Webhook inbox, edge cache, signed waiting-room places** | Webhooks, viral reads and queues survive failures | < 0.5k (the edge cache also lowers reader cost) | — |
| **Total premium** | 99.99% instead of about 99.95% (≈ 4 instead of ≈ 22 minutes a month) | **≈ 38–49k**, about 38% of the bill | |

**Is it worth it?** At an assumed $5 average service fee on ~3M tickets, fee revenue is about $15M a month, and the premium is about 0.3% of it. Spread over an average month, the ~18 extra minutes of downtime it prevents would cost only a few thousand dollars in fees. The case rests on timing: a major on-sale concentrates a large share of revenue, and organizer trust, into minutes, and that is when outages happen, because that is when load peaks.

**No standby-only regions.** Each cell fails over to the nearest region already running Dhoomdhaam, so its failover capacity sits in a region that is paid for anyway. A standby-only region beside each home region (Hyderabad for Mumbai, Ohio for N. Virginia, Ireland for Frankfurt) would shorten fans' round trips after a failover, for about $5–8k a month more: three more EKS clusters, NAT gateways, load balancers, Cloud WAN attachments and monitoring, and three more regions to drill.

---

## 4. What never scales down

Cells and read databases follow demand between on-sales, but some costs must be in place before a failure happens:
- AZ-loss headroom in every region.
- Each cell's capacity in its failover region, including its failover copy's writer-sized instance and reserved EKS capacity.
- Each cell's Redis copies in the other regions, at their primary's size.
- Each region's read database, at its minimum size.
- The minimum of two cells per region.
- The ARC cluster and Shield Advanced.

Background jobs are not on this list: they cost nothing when idle, and after a failover they are re-derived from the database rather than replicated.

This floor is about 40% of the production bill.

---

## 5. Cost levers

| Lever | Saves | Trade-off |
|---|---|---|
| Savings Plans and reserved Aurora and ElastiCache nodes | 30–40% on those lines (≈ 15–20k) | 1–3 year commitment |
| Serverless v2 readers in the read databases, with a low minimum | Most of a read database's reader cost when its region is quiet | A remote on-sale's first seconds are slower |
| Aurora I/O-Optimized once I/O passes about a quarter of the Aurora bill | I/O charges | Higher instance price |
| Bot Control and CAPTCHA only on the waiting room and booking paths | Most of the WAF request charges | Browsing protected by rate rules only |
| Long browser caching of app files; optimized images | CloudFront data and requests | Release cache-busting |
| VPC endpoints for S3, ECR, SQS, KMS and Secrets Manager | NAT data processing | Endpoint hours |
| Sampled traces, short log retention, fewer metric series | Observability | Less detail for rare incidents |
| App push or messaging apps instead of SMS where allowed | Most of the SMS bill | Reach in markets where SMS is the norm |
| Staging scaled to zero outside test runs | Most of staging | Slower start of each run |
| ElastiCache for Valkey instead of Redis OSS | About 20% of the ElastiCache line (≈ 2.5–3k) | Another engine to qualify; the scripts and Global Datastore work the same |
| Cells added with demand, not ahead of it | One cell ≈ 4–5k | Lead time before a dedicated mega on-sale cell |

---

## 6. Operating cost

- **Team.** Three regions, six cells, the replication into three read databases, game days and 24×7 on-call need a platform and SRE team of about 6–8 engineers over at least two time zones, so no one is on call more than about one week in six.
- **Tracking.** Every resource is tagged with its cell, region and service. Cost per booking, per cell and per on-sale is shown beside the SLOs in Grafana, with AWS Budgets alarms at 80% and 100% of plan.
- **Review.** Each month, every line of the §3 premium is checked against the availability budget it pays for. A feature that no longer pays for its line is a candidate to remove.
