# Data model (M0 slice + planned)

Schemas: `core`, `runtime`, `audit`.

## core (M0 implemented)

| Table | Purpose |
|-------|---------|
| agents | Persistent agent identity |
| agent_versions | Versioned agent config (no LLM runtime in M0) |
| projects | Container for work |
| tasks | Logical work unit + status FSM |
| task_runs | Attempts at executing a task |
| artifacts | Opaque refs (uri + checksum) |

## core (planned — ADR-021 / Bootstrap §8)

| Table | Purpose |
|-------|---------|
| initiatives | Top-level work: `initiative_type`, `pipeline_profile_id`, `client_source`, `parent_initiative_id`, budgets |
| pipeline_profiles | Dynamic stage sets / depth / approvals / exit criteria |
| initiative_stages | Instance of library stages on an initiative |
| cost_attributions | Always-on model/worker/infra cost → Initiative + Task (+ Project) |

### initiative_type

`OWNER_DIRECTED` | `OWNER_SPONSORED_COMMERCIAL` | `AUTONOMOUS_COMMERCIAL` | `CLIENT_DELIVERY` | `INTERNAL_CAPABILITY`

### client_source (nullable)

`owner_provided` | `trusted_referral` | `inbound` | `autonomous_pipeline`

### Product modes ↔ types

1. Autonomous business → `AUTONOMOUS_COMMERCIAL`  
2. Owner / trusted → `OWNER_DIRECTED` (+ `INTERNAL_CAPABILITY`)  
3. External client delivery → `CLIENT_DELIVERY`  
4. Mixed → parent/child + profile composition  

Shared **coding kernel** does not own authority; Task/TaskRun in Core does.

## runtime

| Table | Purpose |
|-------|---------|
| outbox | Transactional outbox → Redis Streams |

## audit

| Table | Purpose |
|-------|---------|
| events | Append-only audit log |

Task/TaskRun statuses: CREATED → READY → LEASED → RUNNING ↔ WAITING_* → SUCCEEDED|FAILED|CANCELLED|TIMED_OUT.
