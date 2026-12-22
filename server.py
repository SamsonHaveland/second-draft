"""Second Draft: a small writing assistant. Serves public/ and streams drafts from Claude."""

import json
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import anthropic

MODEL = os.environ.get("SECOND_DRAFT_MODEL", "claude-opus-5-6")
PORT = int(os.environ.get("PORT", "8787"))
MAX_BODY = 400_000  # bytes; a long chat with pasted emails fits comfortably
FORMATS = {"message", "email", "reply", "post", "story"}

SYSTEM = """You write on behalf of the person you are talking to: messages, emails, \
replies, posts and stories they would rather not write themselves.

Write the way a person writes. Plain words, natural rhythm, the length the situation \
calls for. No filler openings, no summary endings, no bullet points unless asked.

Return only the piece itself, ready to send, with no preamble and no notes after it. \
For an email, put the subject on the first line as "Subject: ...".

Use only the facts you are given. If a fact the piece cannot work without is missing \
(a date, a name, an amount), ask for it in one short question instead of inventing it.

When the person asks for a change, return the whole revised piece."""


def build_system(body):
    parts = [SYSTEM]
    fmt = body.get("format")
    if fmt in FORMATS:
        parts.append(f"Unless told otherwise, the piece is a {fmt}.")
    person = body.get("person")
    if isinstance(person, dict) and isinstance(person.get("name"), str) and person["name"].strip():
        notes = person.get("notes") if isinstance(person.get("notes"), str) else ""
        parts.append(
            "It is for this reader. Fit the tone to them.\n"
            f"Name: {person['name'].strip()[:200]}\nNotes: {notes.strip()[:2000] or 'none'}"
        )
    return "\n\n".join(parts)


def clean_messages(body):
    messages = []
    for m in body["messages"]:
        role, content = m["role"], m["content"]
        if role not in ("user", "assistant") or not isinstance(content, str) or not content.strip():
            raise ValueError("bad message")
        messages.append({"role": role, "content": content})
    if not messages or messages[-1]["role"] != "user":
        raise ValueError("conversation must end on a user message")
    return messages


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def local_request(self):
        """Only this machine's own page may spend the API credits."""
        host = self.headers.get("Host", "")
        if host.rsplit(":", 1)[0] not in ("localhost", "127.0.0.1"):
            return False
        origin = self.headers.get("Origin")
        return origin is None or origin == f"http://{host}"

    def do_POST(self):
        if self.path != "/api/write":
            return self.send_error(404)
        if not self.local_request():
            return self.send_error(403)
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= MAX_BODY:
            return self.send_error(413, "Conversation too long")
        try:
            body = json.loads(self.rfile.read(length))
            messages = clean_messages(body)
        except (ValueError, KeyError, TypeError):
            return self.send_error(400, "Malformed request")

        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.end_headers()

        def emit(obj):
            self.wfile.write((json.dumps(obj) + "\n").encode())
            self.wfile.flush()

        try:
            # Zero-arg client: ANTHROPIC_API_KEY, or an `ant auth login` profile.
            client = anthropic.Anthropic()
            with client.beta.messages.stream(
                model=MODEL,
                max_tokens=16000,
                output_config={"effort": "medium"},
                # If the model declines, the API retries on a fallback model in the same call.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                system=build_system(body),
                messages=messages,
            ) as stream:
                for text in stream.text_stream:
                    emit({"text": text})
                final = stream.get_final_message()
            if final.stop_reason == "refusal":
                emit({"error": "Claude declined to write this one. Try rephrasing the request."})
            elif final.stop_reason == "max_tokens":
                emit({"error": "The draft was cut off at the length limit. Ask for it in parts."})
        except (BrokenPipeError, ConnectionResetError):
            return  # the reader pressed Stop
        except anthropic.AuthenticationError:
            emit({"error": "The API sign-in was rejected. Run `ant auth login` or check ANTHROPIC_API_KEY, then restart the server."})
        except anthropic.RateLimitError:
            emit({"error": "Rate limited. Wait a minute and try again."})
        except anthropic.APIConnectionError:
            emit({"error": "Could not reach the Claude API. Check your internet connection."})
        except anthropic.APIStatusError as e:
            emit({"error": f"The Claude API returned an error ({e.status_code}): {e.message}"})
        except (anthropic.AnthropicError, TypeError) as e:
            # The SDK raises before any request when it finds no credentials.
            self.log_error("draft failed: %r", e)
            emit({"error": "Not signed in to the Claude API. Run `ant auth login` or set ANTHROPIC_API_KEY, then restart the server."})

if __name__ == "__main__":
    handler = partial(Handler, directory=str(Path(__file__).parent / "public"))
    print(f"Second Draft is running at http://localhost:{PORT}  (model: {MODEL})")
    ThreadingHTTPServer(("127.0.0.1", PORT), handler).serve_forever()
