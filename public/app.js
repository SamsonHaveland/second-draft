// Second Draft front end. All state lives in this browser's localStorage.
const KEY = "second-draft-v1";
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const uid = () => Math.random().toString(36).slice(2, 10);

const STARTERS = [
  "Text my landlord that the kitchen tap is still leaking, a week after the plumber came.",
  "Email a client to say the invoice is 30 days overdue. Firm but friendly.",
  "Turn down a wedding invitation from an old friend without making it awkward.",
];

let state = { chats: [], people: [], current: null, theme: "auto", format: "message" };
try {
  Object.assign(state, JSON.parse(localStorage.getItem(KEY)) || {});
} catch { /* storage blocked or corrupt: start fresh */ }
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* still works for this visit */ }
};

let controller = null; // set while a draft is streaming
let streamingText = "";
let lastError = null;

const chat = () => state.chats.find((c) => c.id === state.current) || null;
const busy = () => controller !== null;

function applyTheme() {
  if (state.theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = state.theme;
  $("theme").value = state.theme;
}

function renderSidebar() {
  $("chat-list").replaceChildren(...state.chats.map((c) =>
    el("li", {},
      el("button", { type: "button", textContent: c.title, ariaCurrent: String(c.id === state.current), onclick: () => openChat(c.id) }),
    )));
  $("no-chats").hidden = state.chats.length > 0;

  $("people-list").replaceChildren(...state.people.map((p) =>
    el("li", {},
      el("span", { textContent: p.name, title: p.notes }),
      el("button", { type: "button", className: "remove", textContent: "Remove", ariaLabel: `Remove ${p.name}`, onclick: () => removePerson(p.id) }),
    )));

  const c = chat();
  const selected = c ? c.personId : $("person").value;
  $("person").replaceChildren(
    el("option", { value: "", textContent: "No one in particular" }),
    ...state.people.map((p) => el("option", { value: p.id, textContent: p.name })),
  );
  $("person").value = state.people.some((p) => p.id === selected) ? selected : "";
  $("format").value = c ? c.format : state.format;
}

function renderThread() {
  const c = chat();
  $("title").textContent = c ? c.title : "What do you need written?";
  document.title = c ? `${c.title} · Second Draft` : "Second Draft";
  $("delete-chat").hidden = !c || busy();
  $("send").disabled = busy();
  $("stop").hidden = !busy();

  const nodes = [];
  if (!c) {
    nodes.push(el("div", { className: "empty" },
      el("p", { textContent: "Describe it the way you would to a friend. For example:" }),
      el("ul", {}, ...STARTERS.map((s) =>
        el("li", {}, el("button", { type: "button", textContent: s, onclick: () => { $("prompt").value = s; $("prompt").focus(); } }))))));
  } else {
    c.messages.forEach((m, i) => {
      nodes.push(el("div", { className: `msg ${m.role}`, textContent: m.content }));
      if (m.role === "assistant") nodes.push(tools(m.content, i === c.messages.length - 1));
    });
    if (busy()) nodes.push(el("div", { className: `msg assistant${streamingText ? "" : " pending"}`, textContent: streamingText || "Writing…" }));
    if (lastError && !busy()) {
      nodes.push(el("div", { className: "error", role: "alert" },
        el("p", { textContent: lastError }),
        // Retrying only makes sense while the request is still unanswered.
        ...(c.messages.at(-1)?.role === "user" ? [el("button", { type: "button", textContent: "Try again", onclick: () => generate() })] : [])));
    }
  }
  const thread = $("thread");
  thread.replaceChildren(...nodes);
  thread.scrollTop = thread.scrollHeight;
}

function tools(text, isLast) {
  const copy = el("button", { type: "button", textContent: "Copy" });
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = "Copied"; }
    catch { copy.textContent = "Copy failed: select the text instead"; }
    setTimeout(() => { copy.textContent = "Copy"; }, 2000);
  };
  const row = el("div", { className: "tools" }, copy);
  if (isLast && !busy()) {
    for (const [label, ask] of [["Shorter", "Make it shorter."], ["Warmer", "Make it warmer."], ["More formal", "Make it more formal."]]) {
      row.append(el("button", { type: "button", textContent: label, onclick: () => send(ask) }));
    }
  }
  return row;
}

function render() { renderSidebar(); renderThread(); }

function openChat(id) {
  if (busy()) return;
  state.current = id;
  lastError = null;
  document.body.classList.remove("menu-open");
  $("menu").ariaExpanded = "false";
  save(); render();
  $("prompt").focus();
}

function removePerson(id) {
  state.people = state.people.filter((p) => p.id !== id);
  state.chats.forEach((c) => { if (c.personId === id) c.personId = ""; });
  save(); render();
}

function send(text) {
  text = text.trim();
  if (!text || busy()) return;
  let c = chat();
  if (!c) {
    c = { id: uid(), title: text.length > 48 ? `${text.slice(0, 48).trimEnd()}…` : text, personId: $("person").value, format: $("format").value, messages: [] };
    state.chats.unshift(c);
    state.current = c.id;
  }
  c.messages.push({ role: "user", content: text });
  $("prompt").value = "";
  generate();
}

// Streams a draft for the current chat, which must end on a user message.
async function generate() {
  const c = chat();
  if (!c || busy() || c.messages.at(-1)?.role !== "user") return;
  controller = new AbortController();
  streamingText = "";
  lastError = null;
  save(); render();

  const person = state.people.find((p) => p.id === c.personId);
  try {
    const res = await fetch("/api/write", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: c.messages, format: c.format, person: person && { name: person.name, notes: person.notes } }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(res.status === 413 ? "This chat is too long to send. Start a new draft." : `The server refused the request (${res.status}).`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.error) lastError = event.error;
        if (event.text) { streamingText += event.text; renderThread(); }
      }
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      lastError = err instanceof TypeError ? "Could not reach the Second Draft server. Check that server.py is still running." : err.message;
    }
  }
  // Keep whatever arrived, including a draft the reader stopped part-way.
  if (streamingText.trim()) {
    c.messages.push({ role: "assistant", content: streamingText });
    if (lastError) lastError += " The part that arrived is kept above.";
  }
  controller = null;
  streamingText = "";
  save(); render();
}

// Wiring
$("composer").addEventListener("submit", (e) => { e.preventDefault(); send($("prompt").value); });
$("prompt").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send($("prompt").value); }
});
$("stop").addEventListener("click", () => controller?.abort());
$("new-chat").addEventListener("click", () => openChat(null));
$("delete-chat").addEventListener("click", () => {
  const button = $("delete-chat");
  if (button.dataset.armed) {
    state.chats = state.chats.filter((c) => c.id !== state.current);
    delete button.dataset.armed;
    button.textContent = "Delete chat";
    openChat(null);
  } else {
    button.dataset.armed = "1";
    button.textContent = "Click again to delete";
    setTimeout(() => { delete button.dataset.armed; button.textContent = "Delete chat"; }, 3000);
  }
});
$("person-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = $("person-name").value.trim();
  if (!name) return;
  const person = { id: uid(), name, notes: $("person-notes").value.trim() };
  state.people.push(person);
  e.target.reset();
  save(); renderSidebar();
  const c = chat();
  if (c) c.personId = person.id;
  $("person").value = person.id;
  save();
});
$("person").addEventListener("change", () => { const c = chat(); if (c) { c.personId = $("person").value; save(); } });
$("format").addEventListener("change", () => {
  state.format = $("format").value;
  const c = chat();
  if (c) c.format = state.format;
  save();
});
$("theme").addEventListener("change", () => { state.theme = $("theme").value; save(); applyTheme(); });
$("menu").addEventListener("click", () => {
  const open = document.body.classList.toggle("menu-open");
  $("menu").ariaExpanded = String(open);
  if (open) $("new-chat").focus();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  document.body.classList.remove("menu-open");
  $("menu").ariaExpanded = "false";
});

if (!chat()) state.current = null;
applyTheme();
render();
