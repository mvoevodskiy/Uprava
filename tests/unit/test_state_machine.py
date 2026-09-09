from domain.tasks.state_machine import (
    IllegalTransitionError,
    TaskStatus,
    assert_transition,
    can_transition,
    is_terminal,
)
import pytest


def test_happy_path_to_success():
    status = TaskStatus.CREATED
    for target in (
        TaskStatus.READY,
        TaskStatus.LEASED,
        TaskStatus.RUNNING,
        TaskStatus.SUCCEEDED,
    ):
        status = assert_transition(status, target)
    assert is_terminal(status)


def test_waiting_tool_roundtrip():
    status = TaskStatus.RUNNING
    status = assert_transition(status, TaskStatus.WAITING_TOOL)
    status = assert_transition(status, TaskStatus.RUNNING)
    assert status == TaskStatus.RUNNING


def test_illegal_skip_ready():
    with pytest.raises(IllegalTransitionError):
        assert_transition(TaskStatus.CREATED, TaskStatus.RUNNING)


def test_terminal_is_final():
    assert not can_transition(TaskStatus.SUCCEEDED, TaskStatus.RUNNING)
    assert not can_transition(TaskStatus.FAILED, TaskStatus.READY)
