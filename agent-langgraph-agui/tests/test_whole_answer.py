"""Every word a provider sends reaches the person, however the provider splits its stream.

A stand-in provider answers over a real socket, one small piece at a time, so a frame and a character
are both cut across reads. What is checked is the text of the answer's own events, in order: the first
screens, the live chat and every text channel read those, and not the snapshot that ends the run.
"""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest
from harness_support import _run_input

QUESTION = [{"id": "user-1", "role": "user", "content": "What is 17 times 23?"}]

USAGE = {"promptTokenCount": 7, "candidatesTokenCount": 9, "totalTokenCount": 16}


def _openai(*parts):
    """A chat-completions stream; each part is a delta and the finish reason sent with it."""
    frames = [
        {
            "id": "chatcmpl-openbot-ci",
            "object": "chat.completion.chunk",
            "created": 0,
            "model": "stand-in",
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
        }
        for delta, finish in parts
    ]
    return "".join(
        f"data: {json.dumps(frame, ensure_ascii=False)}\n\n" for frame in frames
    ) + "data: [DONE]\n\n"


def _google(*parts):
    """A Gemini stream; each part is the content parts of one frame and its finish reason."""
    return "".join(
        "data: "
        + json.dumps(
            {
                "candidates": [
                    {
                        "content": {"role": "model", "parts": content},
                        "index": 0,
                        **({"finishReason": finish} if finish else {}),
                    }
                ],
                "modelVersion": "gemini-2.5-flash",
                **({"usageMetadata": USAGE} if finish else {}),
            },
            ensure_ascii=False,
        )
        + "\r\n\r\n"
        for content, finish in parts
    )


@pytest.fixture
def provider(monkeypatch):
    """`provider(kind, stream, step)`: answer the next runs with `stream`, `step` bytes at a time."""
    served = {}

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def do_POST(self):
            self.rfile.read(int(self.headers.get("content-length", 0)))
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.send_header("transfer-encoding", "chunked")
            self.end_headers()
            body, step = served["stream"].encode(), served["step"]
            for at in range(0, len(body), step):
                piece = body[at : at + step]
                self.wfile.write(b"%x\r\n%s\r\n" % (len(piece), piece))
                self.wfile.flush()
            self.wfile.write(b"0\r\n\r\n")

        def log_message(self, *_args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}"

    def use(kind, stream, step=4096):
        served.update(stream=stream, step=step)
        monkeypatch.setenv("MANAGED_AGENT_TOKEN", "ci-token")
        monkeypatch.setenv("BOT_PROVIDER", kind)
        monkeypatch.setenv("BOT_MODEL", "stand-in")
        monkeypatch.setenv("OPENAI_API_KEY", "sk-openbot-ci")
        monkeypatch.setenv("OPENAI_BASE_URL", f"{address}/v1")
        monkeypatch.setenv("GOOGLE_API_KEY", "openbot-ci")
        monkeypatch.setenv("GOOGLE_GENERATIVE_AI_BASE_URL", address)

    yield use
    server.shutdown()
    server.server_close()


async def _events():
    from src import main

    transport = httpx.ASGITransport(app=main.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://harness") as client:
        response = await client.post(
            "/",
            json={**_run_input(QUESTION), "tools": []},
            headers={main.TOKEN_HEADER: "ci-token", "accept": "text/event-stream"},
        )
    return [
        json.loads(line.removeprefix("data: "))
        for line in response.text.splitlines()
        if line.startswith("data: ")
    ]


def _answer(events):
    """The answer the events spell out, and a check that it is one message, opened and closed once."""
    text = [e for e in events if e["type"].startswith("TEXT_MESSAGE_")]
    assert [e["type"] for e in text] == [
        "TEXT_MESSAGE_START",
        *["TEXT_MESSAGE_CONTENT"] * (len(text) - 2),
        "TEXT_MESSAGE_END",
    ]
    assert len({e["messageId"] for e in text}) == 1
    assert events[-1]["type"] == "RUN_FINISHED"
    return "".join(e.get("delta", "") for e in text)


@pytest.mark.asyncio
@pytest.mark.parametrize("step", [3, 4096])
async def test_the_last_words_sent_together_with_the_end_marker_are_kept(provider, step):
    provider(
        "openai",
        _openai(
            ({"role": "assistant", "content": ""}, None),
            ({"reasoning_content": "17 × 20 = 340, 17 × 3 = 51."}, None),
            ({"content": "17 × 23 = **39"}, None),
            ({"content": "1**"}, "stop"),
        ),
        step,
    )
    assert _answer(await _events()) == "17 × 23 = **391**"


@pytest.mark.asyncio
async def test_an_answer_sent_in_one_piece_with_its_end_marker_is_an_answer(provider):
    provider("openai", _openai(({"role": "assistant", "content": "391"}, "stop")))
    assert _answer(await _events()) == "391"


@pytest.mark.asyncio
async def test_a_gemini_answer_keeps_the_words_in_its_last_frame(provider):
    provider(
        "google_genai",
        _google(([{"text": "17 × 23 = **39"}], None), ([{"text": "1**"}], "STOP")),
        3,
    )
    events = await _events()
    assert _answer(events) == "17 × 23 = **391**"
    # Counted once, although the last frame is read in two parts.
    [usage] = events[-1]["usage"]
    assert (usage["inputTokens"], usage["outputTokens"]) == (7, 9)


@pytest.mark.asyncio
async def test_words_sent_beside_a_models_thinking_are_kept_and_the_thinking_is_not_the_answer(
    provider,
):
    provider(
        "google_genai",
        _google(
            ([{"text": "340 + 51", "thought": True}, {"text": "17 × 23 = "}], None),
            ([{"text": "**39"}, {"text": "1**"}], "STOP"),
        ),
    )
    assert _answer(await _events()) == "17 × 23 = **391**"
