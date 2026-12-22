# Second Draft

A small writing assistant for the messages, emails, replies, posts and stories you would rather not write. Say what you need and who it is for; Claude writes the draft, and you ask for changes until it is right.

It runs on your own machine: a Python server streams drafts from the Claude API, and the page keeps your chats and people in your browser's local storage. Nothing is stored on a server.

## Run it

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
.venv/bin/python server.py
```

Then open http://localhost:8787.

| Setting | Default | What it does |
|---|---|---|
| `PORT` | `8787` | Port the server listens on (127.0.0.1 only) |
| `SECOND_DRAFT_MODEL` | `claude-opus-5-6` | Claude model that writes the drafts |

API usage is billed to your Claude Console organization. The default model needs 30-day data retention on that organization.

## What it does

- Pick a kind (message, email, reply, post, story) and, optionally, a person you write to. A person's notes ("my landlord, formal", "college friend, we joke a lot") set the tone.
- Drafts stream in as they are written. Stop keeps what has arrived.
- Copy, or ask for Shorter, Warmer, More formal, or any change in your own words.
- Light and dark themes follow the device unless you choose one.

## Files

- `server.py`: serves `public/` and the one endpoint, `POST /api/write`.
- `public/index.html`, `style.css`, `app.js`: the page. No build step, no dependencies.

## Design notes

Built after auditing an existing AI writing app. Things done differently here:

- No sign-in wall, so no error state rendered behind one. Errors appear only when a request fails, say what went wrong, and "Try again" resends the request.
- One top-level heading; nothing hidden is exposed to screen readers.
- One theme control.
- All buttons and selects are at least 44px tall.
- No cookie banner, analytics or third-party requests.
- The server only accepts requests from its own page on localhost, so another site open in your browser cannot spend your API credits.

## Licence

MIT. See [LICENSE](LICENSE).
