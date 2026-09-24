"""Shop wizard step machine for messenger intake (CHAT-02 / D-08/D-09/D-10).

Pure-ish FSM over draft dict + step string. Persists via ChannelDialogSession helpers.
Confirm builds Gateway initiative.create payload — never writes Initiative rows directly.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from domain.initiatives.enums import ClientSource, InitiativeType
from storage.db.models import ChannelDialogSession

# --- Steps ---
STEP_TYPE = "type"
STEP_CLIENT_SOURCE = "client_source"
STEP_NAME = "name"
STEP_BUDGET = "budget_optional"
STEP_ECONOMICS = "economics_optional"
STEP_CONFIRM = "confirm"
STEP_DONE = "done"

WIZARD_STEPS = frozenset(
    {
        STEP_TYPE,
        STEP_CLIENT_SOURCE,
        STEP_NAME,
        STEP_BUDGET,
        STEP_ECONOMICS,
        STEP_CONFIRM,
        STEP_DONE,
    }
)

# Bind sessions use await_bind — wizard sessions never share that step.
_WIZARD_PEER_STEPS = frozenset(WIZARD_STEPS - {STEP_DONE})

ALLOWED_INITIATIVE_TYPES = frozenset(
    {
        InitiativeType.OWNER_DIRECTED.value,
        InitiativeType.CLIENT_DELIVERY.value,
    }
)
ALLOWED_CLIENT_SOURCES = frozenset(
    {
        ClientSource.OWNER_PROVIDED.value,
        ClientSource.TRUSTED_REFERRAL.value,
        ClientSource.INBOUND.value,
    }
)

INPUT_SKIP = "skip"
INPUT_CONFIRM = "confirm"
INPUT_CANCEL = "cancel"

CALLBACK_PREFIX = "wiz:"

DEFAULT_WIZARD_TTL = timedelta(hours=1)

# Russian short prompts (messenger UX, not Owner Web i18n)
PROMPT_TYPE = "Выберите тип инициативы:"
PROMPT_NAME = "Введите название / цель:"
PROMPT_BUDGET = "Бюджет (копейки) или «Пропустить»:"
PROMPT_ECONOMICS = "Экономика / бюджет (копейки) или «Пропустить»:"
PROMPT_CLIENT_SOURCE = "Источник клиента:"
PROMPT_CONFIRM = "Подтвердите создание инициативы:"
PROMPT_RESTART = "Сессия истекла. Начните заново: /new"
PROMPT_CANCELLED = "Мастер отменён."
PROMPT_DONE = "Инициатива создана."
PROMPT_BAD_TYPE = "Доступны только OWNER_DIRECTED и CLIENT_DELIVERY."
PROMPT_BAD_SOURCE = "autonomous_pipeline недоступен. Выберите другой источник."
PROMPT_BAD_NAME = "Название не может быть пустым."
PROMPT_BAD_BUDGET = "Введите целое число ≥ 0 или «Пропустить»."
PROMPT_BAD_CONFIRM = "Нажмите «Подтвердить» или «Отмена»."

LABEL_OWNER_DIRECTED = "OWNER_DIRECTED"
LABEL_CLIENT_DELIVERY = "CLIENT_DELIVERY"
LABEL_OWNER_PROVIDED = "owner_provided"
LABEL_TRUSTED_REFERRAL = "trusted_referral"
LABEL_INBOUND = "inbound"
LABEL_SKIP = "Пропустить"
LABEL_CONFIRM = "Подтвердить"
LABEL_CANCEL = "Отмена"


@dataclass(slots=True)
class WizardTransition:
    """Result of one wizard step transition."""

    status: str  # ok | error | confirmed | cancelled | expired
    step: str
    draft: dict[str, Any] = field(default_factory=dict)
    prompt: str = ""
    reply_markup: dict[str, Any] | None = None
    error: str | None = None
    create_payload: dict[str, Any] | None = None


def _type_keyboard() -> dict[str, Any]:
    return {
        "inline_keyboard": [
            [
                {
                    "text": LABEL_OWNER_DIRECTED,
                    "callback_data": f"{CALLBACK_PREFIX}type:{InitiativeType.OWNER_DIRECTED.value}",
                }
            ],
            [
                {
                    "text": LABEL_CLIENT_DELIVERY,
                    "callback_data": f"{CALLBACK_PREFIX}type:{InitiativeType.CLIENT_DELIVERY.value}",
                }
            ],
            [
                {
                    "text": LABEL_CANCEL,
                    "callback_data": f"{CALLBACK_PREFIX}{INPUT_CANCEL}",
                }
            ],
        ]
    }


def _client_source_keyboard() -> dict[str, Any]:
    return {
        "inline_keyboard": [
            [
                {
                    "text": LABEL_OWNER_PROVIDED,
                    "callback_data": f"{CALLBACK_PREFIX}src:{ClientSource.OWNER_PROVIDED.value}",
                }
            ],
            [
                {
                    "text": LABEL_TRUSTED_REFERRAL,
                    "callback_data": f"{CALLBACK_PREFIX}src:{ClientSource.TRUSTED_REFERRAL.value}",
                }
            ],
            [
                {
                    "text": LABEL_INBOUND,
                    "callback_data": f"{CALLBACK_PREFIX}src:{ClientSource.INBOUND.value}",
                }
            ],
            [
                {
                    "text": LABEL_CANCEL,
                    "callback_data": f"{CALLBACK_PREFIX}{INPUT_CANCEL}",
                }
            ],
        ]
    }


def _skip_cancel_keyboard() -> dict[str, Any]:
    return {
        "inline_keyboard": [
            [
                {
                    "text": LABEL_SKIP,
                    "callback_data": f"{CALLBACK_PREFIX}{INPUT_SKIP}",
                },
                {
                    "text": LABEL_CANCEL,
                    "callback_data": f"{CALLBACK_PREFIX}{INPUT_CANCEL}",
                },
            ]
        ]
    }


def _confirm_keyboard() -> dict[str, Any]:
    return {
        "inline_keyboard": [
            [
                {
                    "text": LABEL_CONFIRM,
                    "callback_data": f"{CALLBACK_PREFIX}{INPUT_CONFIRM}",
                },
                {
                    "text": LABEL_CANCEL,
                    "callback_data": f"{CALLBACK_PREFIX}{INPUT_CANCEL}",
                },
            ]
        ]
    }


def _confirm_summary(draft: dict[str, Any]) -> str:
    lines = [
        PROMPT_CONFIRM,
        f"тип: {draft.get('initiative_type')}",
        f"название: {draft.get('name')}",
    ]
    if draft.get("client_source"):
        lines.append(f"источник: {draft['client_source']}")
    budget = draft.get("approved_budget_minor")
    if budget is not None:
        lines.append(f"бюджет: {budget}")
    return "\n".join(lines)


def start_wizard() -> WizardTransition:
    """Initial type-selection step."""
    return WizardTransition(
        status="ok",
        step=STEP_TYPE,
        draft={},
        prompt=PROMPT_TYPE,
        reply_markup=_type_keyboard(),
    )


def _is_expired(expires_at: datetime | None, now: datetime) -> bool:
    if expires_at is None:
        return False
    exp = expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=UTC)
    n = now if now.tzinfo else now.replace(tzinfo=UTC)
    return n >= exp.astimezone(UTC)


def _normalize_input(raw: str) -> str:
    text = (raw or "").strip()
    lower = text.lower()
    # Strip wizard callback prefix payloads to bare values
    if text.startswith(CALLBACK_PREFIX):
        rest = text[len(CALLBACK_PREFIX) :]
        if rest.startswith("type:"):
            return rest[5:]
        if rest.startswith("src:"):
            return rest[4:]
        return rest
    # Russian skip / confirm / cancel aliases
    if lower in {"/skip", "skip", "пропустить"}:
        return INPUT_SKIP
    if lower in {"/confirm", "confirm", "подтвердить", "да"}:
        return INPUT_CONFIRM
    if lower in {"/cancel", "cancel", "отмена", "отменить"}:
        return INPUT_CANCEL
    return text


def parse_wizard_callback(callback_data: str | None) -> str | None:
    """Return normalized wizard input if callback_data is a wiz: payload."""
    if not callback_data or not callback_data.startswith(CALLBACK_PREFIX):
        return None
    return _normalize_input(callback_data)


def _build_create_payload(draft: dict[str, Any]) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "name": draft["name"],
        "initiative_type": draft["initiative_type"],
    }
    if draft.get("client_source") is not None:
        payload["client_source"] = draft["client_source"]
    if draft.get("approved_budget_minor") is not None:
        payload["approved_budget_minor"] = draft["approved_budget_minor"]
    return payload


def apply_input(
    step: str,
    draft: dict[str, Any],
    user_input: str,
    *,
    expires_at: datetime | None = None,
    now: datetime | None = None,
) -> WizardTransition:
    """Advance wizard FSM. Does not touch DB or Gateway."""
    clock = now or datetime.now(UTC)
    if _is_expired(expires_at, clock):
        return WizardTransition(
            status="expired",
            step=step,
            draft=dict(draft),
            prompt=PROMPT_RESTART,
            error="session_expired",
        )

    value = _normalize_input(user_input)
    current = dict(draft or {})

    if value == INPUT_CANCEL:
        return WizardTransition(
            status="cancelled",
            step=STEP_DONE,
            draft={},
            prompt=PROMPT_CANCELLED,
        )

    if step == STEP_TYPE:
        if value not in ALLOWED_INITIATIVE_TYPES:
            return WizardTransition(
                status="error",
                step=STEP_TYPE,
                draft=current,
                prompt=PROMPT_BAD_TYPE,
                reply_markup=_type_keyboard(),
                error=PROMPT_BAD_TYPE,
            )
        current["initiative_type"] = value
        if value == InitiativeType.CLIENT_DELIVERY.value:
            return WizardTransition(
                status="ok",
                step=STEP_CLIENT_SOURCE,
                draft=current,
                prompt=PROMPT_CLIENT_SOURCE,
                reply_markup=_client_source_keyboard(),
            )
        return WizardTransition(
            status="ok",
            step=STEP_NAME,
            draft=current,
            prompt=PROMPT_NAME,
        )

    if step == STEP_CLIENT_SOURCE:
        if value == ClientSource.AUTONOMOUS_PIPELINE.value:
            return WizardTransition(
                status="error",
                step=STEP_CLIENT_SOURCE,
                draft=current,
                prompt=PROMPT_BAD_SOURCE,
                reply_markup=_client_source_keyboard(),
                error=PROMPT_BAD_SOURCE,
            )
        if value not in ALLOWED_CLIENT_SOURCES:
            return WizardTransition(
                status="error",
                step=STEP_CLIENT_SOURCE,
                draft=current,
                prompt=PROMPT_BAD_SOURCE,
                reply_markup=_client_source_keyboard(),
                error=PROMPT_BAD_SOURCE,
            )
        current["client_source"] = value
        return WizardTransition(
            status="ok",
            step=STEP_NAME,
            draft=current,
            prompt=PROMPT_NAME,
        )

    if step == STEP_NAME:
        if not value or value in {INPUT_SKIP, INPUT_CONFIRM}:
            return WizardTransition(
                status="error",
                step=STEP_NAME,
                draft=current,
                prompt=PROMPT_BAD_NAME,
                error=PROMPT_BAD_NAME,
            )
        current["name"] = value[:200]
        itype = current.get("initiative_type")
        if itype == InitiativeType.CLIENT_DELIVERY.value:
            return WizardTransition(
                status="ok",
                step=STEP_ECONOMICS,
                draft=current,
                prompt=PROMPT_ECONOMICS,
                reply_markup=_skip_cancel_keyboard(),
            )
        return WizardTransition(
            status="ok",
            step=STEP_BUDGET,
            draft=current,
            prompt=PROMPT_BUDGET,
            reply_markup=_skip_cancel_keyboard(),
        )

    if step in {STEP_BUDGET, STEP_ECONOMICS}:
        if value == INPUT_SKIP:
            current.pop("approved_budget_minor", None)
        else:
            try:
                amount = int(value.replace(" ", ""))
                if amount < 0:
                    raise ValueError("negative")
            except ValueError:
                return WizardTransition(
                    status="error",
                    step=step,
                    draft=current,
                    prompt=PROMPT_BAD_BUDGET,
                    reply_markup=_skip_cancel_keyboard(),
                    error=PROMPT_BAD_BUDGET,
                )
            current["approved_budget_minor"] = amount
        return WizardTransition(
            status="ok",
            step=STEP_CONFIRM,
            draft=current,
            prompt=_confirm_summary(current),
            reply_markup=_confirm_keyboard(),
        )

    if step == STEP_CONFIRM:
        if value != INPUT_CONFIRM:
            return WizardTransition(
                status="error",
                step=STEP_CONFIRM,
                draft=current,
                prompt=PROMPT_BAD_CONFIRM,
                reply_markup=_confirm_keyboard(),
                error=PROMPT_BAD_CONFIRM,
            )
        return WizardTransition(
            status="confirmed",
            step=STEP_DONE,
            draft=current,
            prompt=PROMPT_DONE,
            create_payload=_build_create_payload(current),
        )

    return WizardTransition(
        status="error",
        step=step,
        draft=current,
        prompt=PROMPT_RESTART,
        error="unknown_step",
    )


# --- Session persistence (D-08) ---


async def load_wizard_session(
    session: AsyncSession, *, channel: str, peer_id: str
) -> ChannelDialogSession | None:
    result = await session.execute(
        select(ChannelDialogSession).where(
            ChannelDialogSession.channel == channel,
            ChannelDialogSession.peer_id == peer_id,
            ChannelDialogSession.step.in_(sorted(_WIZARD_PEER_STEPS)),
        )
    )
    return result.scalar_one_or_none()


async def save_wizard_session(
    session: AsyncSession,
    *,
    channel: str,
    peer_id: str,
    step: str,
    draft: dict[str, Any],
    expires_at: datetime | None = None,
) -> ChannelDialogSession:
    row = await load_wizard_session(session, channel=channel, peer_id=peer_id)
    exp = expires_at or (datetime.now(UTC) + DEFAULT_WIZARD_TTL)
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=UTC)
    if row is None:
        row = ChannelDialogSession(
            channel=channel,
            peer_id=peer_id,
            step=step,
            draft=draft,
            expires_at=exp,
        )
        session.add(row)
    else:
        row.step = step
        row.draft = draft
        row.expires_at = exp
    await session.flush()
    return row


async def clear_wizard_session(
    session: AsyncSession, *, channel: str, peer_id: str
) -> None:
    row = await load_wizard_session(session, channel=channel, peer_id=peer_id)
    if row is not None:
        await session.delete(row)
        await session.flush()


def to_channel_reply_markup(
    channel: str, markup: dict[str, Any] | None
) -> dict[str, Any] | None:
    """Adapt Telegram-style inline_keyboard to VK Callback keyboard when needed."""
    if markup is None:
        return None
    if channel != "vk":
        return markup
    rows_in = markup.get("inline_keyboard") or []
    buttons: list[list[dict[str, Any]]] = []
    for row in rows_in:
        out_row: list[dict[str, Any]] = []
        for btn in row:
            out_row.append(
                {
                    "action": {
                        "type": "callback",
                        "label": str(btn.get("text") or "")[:40],
                        "payload": str(btn.get("callback_data") or ""),
                    }
                }
            )
        if out_row:
            buttons.append(out_row)
    return {"inline": True, "buttons": buttons}


def is_wizard_command(text: str | None) -> str | None:
    """Return 'new' | 'cancel' if text is a wizard command, else None."""
    if not text:
        return None
    stripped = text.strip().lower()
    # Telegram may append @botname
    if stripped.startswith("/new"):
        return "new"
    if stripped.startswith("/cancel"):
        return "cancel"
    return None
