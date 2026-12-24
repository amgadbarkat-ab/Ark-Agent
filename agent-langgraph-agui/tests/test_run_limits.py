"""What is left for a run reaches the model last, and never the system prompt or the conversation kept.

The server sends the figures beside the run (`shared/run-limits.ts`). They change every turn, so in the
system prompt they would undo the provider's cache of the role, the tools and the whole conversation.
"""

import pytest
from harness_support import MESSAGES, _post, _run_input, _system_text

NOTE = "[Note from ArkAgent] Phone balance: €12.40"


def _with_note(messages, thread=None):
    payload = _run_input(messages)
    payload["forwardedProps"]["openbotRunLimits"] = NOTE
    if thread:
        payload["threadId"] = thread
    return payload


def _use(monkeypatch, provider, base_url):
    monkeypatch.setenv("MANAGED_AGENT_TOKEN", "ci-token")
    monkeypatch.setenv("BOT_PROVIDER", provider)
    if provider == "anthropic":
        monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-openbot-ci")
        monkeypatch.setenv("ANTHROPIC_BASE_URL", base_url)
    else:
        monkeypatch.setenv("OPENAI_API_KEY", "sk-openbot-ci")
        monkeypatch.setenv("OPENAI_BASE_URL", f"{base_url}/v1")


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", ["anthropic", "openai"])
async def test_the_note_is_the_last_thing_read_and_not_in_the_system_prompt(
    monkeypatch, model_server, provider
):
    base_url, captured = model_server
    _use(monkeypatch, provider, base_url)

    await _post(_run_input(MESSAGES))
    await _post(_with_note(MESSAGES))

    without, noted = captured
    assert _system_text(noted) == _system_text(without)
    assert NOTE in str(noted["messages"][-1]["content"])
    assert MESSAGES[1]["content"] in str(noted["messages"][-1]["content"])
    assert NOTE not in str(without)


@pytest.mark.asyncio
async def test_the_next_run_of_the_thread_does_not_carry_the_last_runs_note(
    monkeypatch, model_server
):
    # The harness remembers a thread in memory; the figures are true for one run only.
    base_url, captured = model_server
    _use(monkeypatch, "openai", base_url)
    first = _with_note(MESSAGES)
    await _post(first)
    await _post(
        {
            **_run_input(
                [
                    *MESSAGES,
                    {"id": "assistant-1", "role": "assistant", "content": "I am Ada."},
                    {"id": "user-2", "role": "user", "content": "Thank you."},
                ]
            ),
            "threadId": first["threadId"],
        }
    )
    assert NOTE in str(captured[0])
    assert NOTE not in str(captured[1])


def test_the_note_stays_where_the_run_began_while_tools_answer():
    from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

    from src import tool_runtime

    asked = HumanMessage("Call them", id="user-2")
    began = [HumanMessage("Hello", id="user-1"), AIMessage("Hi", id="a-1"), asked]
    token = tool_runtime._current.set(
        tool_runtime.RunTools(limits=NOTE, limits_after="user-2")
    )
    try:
        first = tool_runtime.with_limits(began)
        later = tool_runtime.with_limits(
            [
                *began,
                AIMessage("", id="a-2"),
                ToolMessage("a page", tool_call_id="call-1", id="t-1"),
            ]
        )
    finally:
        tool_runtime._current.reset(token)
    assert later[:3] == first
    assert first[2].content == f"Call them\n\n{NOTE}"
    assert later[4].content == "a page"
    # The graph's own message is not the one that was changed.
    assert asked.content == "Call them"
