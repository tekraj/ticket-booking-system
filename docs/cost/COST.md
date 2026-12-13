# Dhoomdhaam — Cost Model

> What the architecture in the [README](../../README.md) costs to run, what the resilience part of that bill buys, and where to save. Figures are monthly estimates for sizing decisions, not a quote.

| | |
|---|---|
| **Status** | v1.1 · 2026-12-13, for architecture blueprint v1.1 (background jobs on Lambda, SQS and EventBridge Scheduler) |
| **Prices** | Approximate AWS on-demand list prices (Graviton, US regions), late 2026; check with the AWS Pricing Calculator before budgeting |
| **Excludes** | Payment provider fees (a pass-through of about 2–3% of each sale, far larger than the infrastructure bill), people, taxes and support plans |

---

## 1. Assumptions

| Driver | Assumed | Source |
|---|---|---|
| Topology | 3 regions × 3 AZs, 2 cells per region (6 cells) | [README §3](../../README.md#3-high-level-architecture) |
| Users | ~1M daily, ~3M monthly, ~50k concurrent at peak | [REQUIREMENTS §3](../requirements/REQUIREMENTS.md#3-non-functional-requirements) |
| Bookings | ~1.5M a month (~5% of daily users book), ~3M tickets | Estimate |
| Edge traffic | ~60 TB and ~3B requests a month | Estimate |
| Background jobs | ~3M hold timers and ~1.5M ticket and refund jobs a month, plus per-minute schedules in every cell | Estimate |
| Messages | Tickets e-mailed for every booking; SMS for ~30% who opt in | Estimate |

---

## 2. Monthly estimate (production)

| Area | What's in it | USD / month |
|---|---|---|
| **Aurora PostgreSQL** | Per cell: writer + 3 readers (r7g.2xlarge class) and RDS Proxy; a writer-sized standby instance per cell; 12 Serverless v2 copies in other regions; storage, replicated writes, backups | 34–40k |
| **ElastiCache for Redis** | Per cell: booking Redis (2 shards with replicas) and pub/sub Redis; warm Redis in each standby region; a rate-limit Redis and a Centrifugo Redis per region | 8–10k |
| **EKS compute** | 3 clusters, including Centrifugo (open source, no license fee); nodes sized to lose an AZ without scaling (+50%), plus reserved standby capacity | 12–16k |
| **Edge** | CloudFront data and requests, CloudFront Functions, Global Accelerator | 8–12k |
| **Network** | 9 NAT gateways, load balancers, Cloud WAN, inter-region and cross-AZ transfer | 4–6k |
| **Security** | Shield Advanced, WAF Bot Control on booking paths, KMS, Secrets Manager | 4–6k |
| **Recovery control** | ARC routing-control cluster, Route 53 health checks | ~2k |
| **Background jobs** | Lambda, SQS and EventBridge Scheduler: hold timers, sweeper, outbox relay, audits, tickets, refunds | < 0.1k |
| **Identity** | Cognito, ~3M monthly users | 9–12k |
| **Messaging** | SES e-mail, SNS SMS | 5–11k |
| **Observability** | Managed Prometheus and Grafana, CloudWatch Logs, tracing, synthetics per cell | 8–12k |
| **Storage and other** | S3 archives and backups, ECR, SQS | ~1k |
| **Total, on-demand** | | **≈ 95–125k** |
| **Total, with commitments** | Savings Plans and reserved Aurora and ElastiCache nodes take 30–40% off those lines | **≈ 80–110k** |
| Staging | Two regions, one cell each, scaled down outside test runs | 10–15k |

**Per booking:** about **$0.05–0.07** in production, or $0.03–0.04 per ticket.

```mermaid
pie showData title Production bill by area (midpoint, USD k)
  "Aurora" : 37
  "EKS compute" : 14
  "Identity" : 10.5
  "Edge" : 10
  "Observability" : 10
  "ElastiCache" : 9
  "Messaging" : 8
  "Network" : 5
  "Security" : 5
  "Recovery control" : 2
  "Other" : 1
```

Aurora is about a third of the bill. Identity, messaging and observability together are about another quarter. These three scale with users and are easy to overlook in an infrastructure review.

---

## 3. Cost of resilience

The premium over a single-region, multi-AZ deployment of the same services, and the line of the [availability budget](../../README.md#81-availability) each item pays for:

| Resilience feature | What it buys | USD / month | Scales down? |
|---|---|---|---|
| **Cells** (6 clusters instead of 3) | A failure touches a sixth of bookings; a writer failover costs ≈ 10 s of budget instead of ≈ 60 s | +12–15k | Partly: cells are added with demand, minimum 2 per region |
| **Read copies in every region** | Local browsing, and the copy each standby is promoted from | +5–9k | Yes: Serverless v2 shrinks when quiet |
| **Standby capacity** (writer-sized instance, reserved EKS, warm Redis) | Region failover in ~6 min with nothing to scale | +9–12k | No |
| **AZ-loss headroom** (+50% compute) | An AZ loss costs ≈ 15 s of budget, not minutes | +4–5k | No |
| **ARC and Route 53 health checks** | Failover without AWS configuration changes | ~2k | No |
| **Second payment provider** | A provider outage costs ≈ 20 s, not the whole outage | No AWS cost; a second integration and its contract | — |
| **Webhook inbox, edge cache, signed waiting-room places** | Webhooks, viral reads and queues survive failures | < 0.5k (the edge cache also lowers reader cost) | — |
| **Total premium** | 99.99% instead of about 99.95% (≈ 4 instead of ≈ 22 minutes a month) | **≈ 33–43k**, about 35–40% of the bill | |

**Is it worth it?** At an assumed $5 average service fee on ~3M tickets, fee revenue is about $15M a month, and the premium is about 0.3% of it. Spread over an average month, the ~18 extra minutes of downtime it prevents would cost only a few thousand dollars in fees. The case rests on timing: a major on-sale concentrates a large share of revenue, and organizer trust, into minutes, and that is when outages happen, because that is when load peaks.

---

## 4. What never scales down

Cells and copies follow demand between on-sales, but some costs must be in place before a failure happens:
- AZ-loss headroom in every region.
- Each cell's standby capacity, including the writer-sized instance and reserved EKS capacity.
- The minimum of two cells per region.
- The ARC cluster and Shield Advanced.

Background jobs are not on this list: they cost nothing when idle, and after a failover they are re-derived from the database rather than replicated.

This floor is about 40% of the production bill.

---

## 5. Cost levers

| Lever | Saves | Trade-off |
|---|---|---|
| Savings Plans and reserved Aurora and ElastiCache nodes | 30–40% on those lines (≈ 15–20k) | 1–3 year commitment |
| Serverless v2 copies with a low minimum | Most of a copy's cost when its region is quiet | A remote on-sale's first seconds are slower |
| Aurora I/O-Optimized once I/O passes about a quarter of the Aurora bill | I/O charges | Higher instance price |
| Bot Control and CAPTCHA only on the waiting room and booking paths | Most of the WAF request charges | Browsing protected by rate rules only |
| Long browser caching of app files; optimized images | CloudFront data and requests | Release cache-busting |
| VPC endpoints for S3, ECR, SQS, KMS and Secrets Manager | NAT data processing | Endpoint hours |
| Sampled traces, short log retention, fewer metric series | Observability | Less detail for rare incidents |
| App push or messaging apps instead of SMS where allowed | Most of the SMS bill | Reach in markets where SMS is the norm |
| Cognito's lowest tier that covers the features in use | Identity | Fewer built-in security features |
| Staging scaled to zero outside test runs | Most of staging | Slower start of each run |
| Cells added with demand, not ahead of it | One cell ≈ 4–5k | Lead time before a dedicated mega on-sale cell |

---

## 6. Operating cost

- **Team.** Three regions, six cells, game days and 24×7 on-call need a platform and SRE team of about 6–8 engineers over at least two time zones, so no one is on call more than about one week in six.
- **Tracking.** Every resource is tagged with its cell, region and service. Cost per booking, per cell and per on-sale is shown beside the SLOs in Grafana, with AWS Budgets alarms at 80% and 100% of plan.
- **Review.** Each month, every line of the §3 premium is checked against the availability budget it pays for. A feature that no longer pays for its line is a candidate to remove.
