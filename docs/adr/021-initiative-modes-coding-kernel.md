# ADR-021: Initiative modes, CLIENT_DELIVERY, shared coding kernel, always-on development cost

## Status

Accepted

## Context

Company OS must run several kinds of work in parallel without duplicating the engineering stack or corrupting portfolio economics:

1. Autonomous business pipeline  
2. Development for Owner / trusted persons  
3. Commercial development for external clients  
4. Mixed combinations  

External clients may be Owner-provided or acquired through the autonomous pipeline. Development cost must be visible even for directive Owner work. Mature coding-orchestrator mechanics (repos, bots, previews, ports) are useful as an execution layer, not as a second source of truth.

## Decision

1. **Product modes (1–4)** are first-class planning language; domain `initiative_type` values are:
   - `OWNER_DIRECTED`
   - `OWNER_SPONSORED_COMMERCIAL`
   - `AUTONOMOUS_COMMERCIAL`
   - `CLIENT_DELIVERY` (new)
   - `INTERNAL_CAPABILITY`

2. **`client_source`** on initiatives that serve an external client:  
   `owner_provided` | `trusted_referral` | `inbound` | `autonomous_pipeline`.

3. **Shared coding kernel** — one IMPLEMENTATION→QA→[PREVIEW]→ACCEPTANCE/DELIVERY capability stack for all modes. Status authority remains Core (Task/TaskRun). Coding runtimes (OpenHands, orchestrator sidecar, etc.) are replaceable workers.

4. **Always attribute development cost** (model + worker + infra) to Initiative/Project/Task for every type. Portfolio isolation remains: Owner-directed spend must not distort autonomous commercial AI Cost Ratio / kill-scale signals; client-delivery margin is tracked per order/line.

5. **Mixed modes** use `parent_initiative_id` and/or PipelineProfile stage composition — never silent P&L blending.

6. Orchestrator-style mechanics (group/project onboarding, messenger intake, live preview, port/path guards, human merge gates) are ported into Tool Gateway + workers/staging, not into Core as SQLite/dialog SoT.

## Consequences

- Schema (post-M0): `core.initiatives`, `pipeline_profiles`, `client_source`, `cost_attributions`.  
- Bootstrap / Technical Spec / настройки updated to match.  
- GSD planning tracks coding-kernel and CLIENT_DELIVERY as explicit requirements.  
- CFO reports always show engineering cost; commercial kill criteria stay portfolio-scoped.
