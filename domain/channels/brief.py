"""Daily brief schedule + tick (SPEC-11 / D-11..D-13).

Defaults: Europe/Moscow slots 09:00 + 18:00. Idempotency: brief.daily:{date}:{slot_index}.
"""

from __future__ import annotations

import asyncio
import logging
import re
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.approvals.states import ApprovalStatus
from domain.channels.notify import list_active_peers
from domain.tasks.state_machine import TERMINAL
from domain.tools import idempotency as gateway_idempotency
from domain.tools.executors.channels import execute_telegram_send, execute_vk_send
from domain.tools.identity import GatewaySubject
from storage.db.models import Approval, ChannelSettings, Task
from storage.outbox.service import enqueue_outbox

logger = logging.getLogger(__name__)

DEFAULT_BRIEF_SCHEDULE: dict[str, Any] = {
    "timezone": "Europe/Moscow",
    "slots": ["09:00", "18:00"],
}
MAX_SLOTS = 4
_SLOT_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
BRIEF_TOP_N_TASKS = 5
BRIEF_TICK_POLL_SECONDS = 45


class _BriefSendCtx:
    __slots__ = ("session", "settings", "subject")

    def __init__(self, session: AsyncSession, settings: Any) -> None:
        self.session = session
        self.settings = settings
        self.subject = GatewaySubject(type="owner", id="brief-tick")


class BriefScheduleError(ValueError):
    """Invalid brief schedule payload."""


def default_brief_schedule() -> dict[str, Any]:
    return {
        "timezone": DEFAULT_BRIEF_SCHEDULE["timezone"],
        "slots": list(DEFAULT_BRIEF_SCHEDULE["slots"]),
    }


def normalize_brief_schedule(raw: dict[str, Any] | None) -> dict[str, Any]:
    """Return a validated schedule or raise BriefScheduleError."""
    if not isinstance(raw, dict):
        raise BriefScheduleError("schedule must be an object")
    timezone = str(raw.get("timezone") or "").strip()
    if not timezone:
        raise BriefScheduleError("timezone is required")
    try:
        ZoneInfo(timezone)
    except ZoneInfoNotFoundError as exc:
        raise BriefScheduleError(f"unknown timezone: {timezone}") from exc
    slots_raw = raw.get("slots")
    if not isinstance(slots_raw, list):
        raise BriefScheduleError("slots must be a list")
    if not (1 <= len(slots_raw) <= MAX_SLOTS):
        raise BriefScheduleError(f"slots must have 1–{MAX_SLOTS} entries")
    slots: list[str] = []
    for item in slots_raw:
        s = str(item).strip()
        if not _SLOT_RE.match(s):
            raise BriefScheduleError(f"invalid slot time: {s!r} (expected HH:MM)")
        slots.append(s)
    return {"timezone": timezone, "slots": slots}


async def get_or_create_settings_row(session: AsyncSession) -> ChannelSettings:
    result = await session.execute(
        select(ChannelSettings).where(ChannelSettings.key == "default")
    )
    row = result.scalar_one_or_none()
    if row is not None:
        return row
    row = ChannelSettings(key="default", brief_schedule=default_brief_schedule())
    session.add(row)
    await session.flush()
    return row


async def load_brief_schedule(session: AsyncSession) -> dict[str, Any]:
    """Load schedule; missing/empty → D-11 defaults."""
    result = await session.execute(
        select(ChannelSettings).where(ChannelSettings.key == "default")
    )
    row = result.scalar_one_or_none()
    if row is None or not isinstance(row.brief_schedule, dict):
        return default_brief_schedule()
    raw = row.brief_schedule
    slots = raw.get("slots")
    if not slots:
        return default_brief_schedule()
    try:
        return normalize_brief_schedule(raw)
    except BriefScheduleError:
        logger.warning("channel_settings.brief_schedule invalid; using defaults")
        return default_brief_schedule()


async def save_brief_schedule(
    session: AsyncSession, schedule: dict[str, Any]
) -> dict[str, Any]:
    """Validate and persist brief schedule on channel_settings."""
    normalized = normalize_brief_schedule(schedule)
    row = await get_or_create_settings_row(session)
    row.brief_schedule = normalized
    await session.flush()
    return normalized


def brief_idempotency_key(day: date | str, slot_index: int) -> str:
    day_s = day.isoformat() if isinstance(day, date) else str(day)
    return f"brief.daily:{day_s}:{int(slot_index)}"


async def render_brief_text(
    session: AsyncSession, *, top_n: int = BRIEF_TOP_N_TASKS
) -> str:
    """D-13: pending Approvals count + open Tasks top N titles."""
    pending = await session.scalar(
        select(func.count())
        .select_from(Approval)
        .where(Approval.status == ApprovalStatus.PENDING.value)
    )
    pending_n = int(pending or 0)

    terminal_values = [s.value for s in TERMINAL]
    result = await session.execute(
        select(Task.title)
        .where(Task.status.notin_(terminal_values))
        .order_by(Task.updated_at.desc())
        .limit(top_n)
    )
    titles = [str(t) for t in result.scalars().all()]

    lines = [
        "Daily brief",
        f"Pending approvals: {pending_n}",
        f"Open tasks: {len(titles)}" + (f" (showing top {top_n})" if titles else ""),
    ]
    for title in titles:
        lines.append(f"- {title}")
    if not titles:
        lines.append("- (none)")
    return "\n".join(lines)


def local_now(timezone: str) -> datetime:
    return datetime.now(ZoneInfo(timezone))


def slot_matches_now(*, slots: list[str], now_local: datetime) -> int | None:
    """Return slot_index if local HH:MM matches a configured slot."""
    hm = f"{now_local.hour:02d}:{now_local.minute:02d}"
    for idx, slot in enumerate(slots):
        if slot == hm:
            return idx
    return None


async def run_brief_slot(
    session: AsyncSession,
    *,
    day: date | str,
    slot_index: int,
    settings: Any | None = None,
) -> dict[str, Any]:
    """Send daily brief once per brief.daily:{day}:{slot_index} (D-12).

    Test helper: invoke without waiting for lifespan clock.
    """
    if settings is None:
        from apps.api.settings import get_settings

        settings = get_settings()

    key = brief_idempotency_key(day, slot_index)
    subject = GatewaySubject(type="owner", id="brief-tick")
    slot = await gateway_idempotency.begin(
        session,
        key=key,
        request_hash=key,
        subject=subject,
    )
    if slot.replay:
        return {
            "replay": True,
            "sent": False,
            "idempotency_key": key,
            "result": slot.result or {},
        }

    text = await render_brief_text(session)
    ctx = _BriefSendCtx(session, settings)
    tg_ok = 0
    vk_ok = 0

    if not getattr(settings, "disable_telegram", True):
        for peer_id in await list_active_peers(session, channel="telegram"):
            result = await execute_telegram_send(
                ctx,
                {
                    "peer_id": peer_id,
                    "text": text,
                    "idempotency_key": f"{key}:telegram:{peer_id}",
                },
            )
            if result.status == "ok":
                tg_ok += 1
            else:
                logger.warning(
                    "brief telegram.send deny peer=%s code=%s",
                    peer_id,
                    result.code,
                )

    if not getattr(settings, "disable_vk", True):
        for peer_id in await list_active_peers(session, channel="vk"):
            result = await execute_vk_send(
                ctx,
                {
                    "peer_id": peer_id,
                    "text": text,
                    "idempotency_key": f"{key}:vk:{peer_id}",
                },
            )
            if result.status == "ok":
                vk_ok += 1
            else:
                logger.warning(
                    "brief vk.send deny peer=%s code=%s",
                    peer_id,
                    result.code,
                )

    outcome = {
        "idempotency_key": key,
        "telegram_ok": tg_ok,
        "vk_ok": vk_ok,
        "text_preview": text[:200],
    }
    await enqueue_outbox(
        session,
        event_type="brief.daily",
        payload={
            "idempotency_key": key,
            "day": day.isoformat() if isinstance(day, date) else str(day),
            "slot_index": int(slot_index),
            "telegram_ok": tg_ok,
            "vk_ok": vk_ok,
        },
        actor_type="system",
        actor_id="brief-tick",
    )
    await gateway_idempotency.complete(session, key=key, result=outcome)
    return {"replay": False, "sent": True, "idempotency_key": key, **outcome}


async def tick_due_brief_slots(
    session: AsyncSession, *, settings: Any | None = None
) -> list[dict[str, Any]]:
    """Check configured timezone/slots against local now; fire due slots."""
    if settings is None:
        from apps.api.settings import get_settings

        settings = get_settings()
    schedule = await load_brief_schedule(session)
    tz = schedule["timezone"]
    now = local_now(tz)
    idx = slot_matches_now(slots=list(schedule["slots"]), now_local=now)
    if idx is None:
        return []
    result = await run_brief_slot(
        session, day=now.date(), slot_index=idx, settings=settings
    )
    return [result]


async def brief_tick_loop(*, poll_seconds: int = BRIEF_TICK_POLL_SECONDS) -> None:
    """Lifespan background loop — Core is SoT for brief (D-12); soft-fail forever."""
    from storage.db.session import get_session_factory

    factory = get_session_factory()
    while True:
        try:
            from apps.api.settings import get_settings

            settings = get_settings()
            async with factory() as session:
                await tick_due_brief_slots(session, settings=settings)
                await session.commit()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("brief tick loop soft-fail (continuing)", exc_info=True)
        try:
            await asyncio.sleep(poll_seconds)
        except asyncio.CancelledError:
            raise


async def start_brief_tick_task() -> asyncio.Task[None] | None:
    """Spawn brief tick asyncio task (soft-fail wrapper for lifespan)."""
    try:
        task = asyncio.create_task(brief_tick_loop(), name="brief-tick")
        logger.info("brief tick loop started (poll=%ss)", BRIEF_TICK_POLL_SECONDS)
        return task
    except Exception:
        logger.warning("brief tick failed to start (continuing)", exc_info=True)
        return None
