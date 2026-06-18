const state = {
  socket: null,
  room: "general",
  name: "",
  color: "#2563eb",
  clientId: crypto.randomUUID(),
  reconnectTimer: null,
  typingTimer: null,
  typingSent: false,
  expectedClose: false,
  messages: new Map()
};

const elements = {
  profileForm: document.querySelector("#profileForm"),
  nameInput: document.querySelector("#nameInput"),
  roomInput: document.querySelector("#roomInput"),
  colorInput: document.querySelector("#colorInput"),
  shareLink: document.querySelector("#shareLink"),
  copyButton: document.querySelector("#copyButton"),
  onlineCount: document.querySelector("#onlineCount"),
  peopleList: document.querySelector("#peopleList"),
  roomTitle: document.querySelector("#roomTitle"),
  status: document.querySelector("#status"),
  messages: document.querySelector("#messages"),
  typing: document.querySelector("#typing"),
  messageForm: document.querySelector("#messageForm"),
  messageInput: document.querySelector("#messageInput")
};

const storedProfile = readProfile();
state.name = storedProfile.name;
state.color = storedProfile.color;
state.room = roomFromLocation() || storedProfile.room || "general";

elements.nameInput.value = state.name;
elements.colorInput.value = state.color;
elements.roomInput.value = state.room;

elements.profileForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const nextRoom = normalizeRoom(elements.roomInput.value);
  state.name = normalizeName(elements.nameInput.value);
  state.color = elements.colorInput.value || state.color;
  state.room = nextRoom;
  saveProfile();
  updateRoomUrl();
  connect();
});

elements.copyButton.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(elements.shareLink.value);
    elements.copyButton.title = "Copied";
    setTimeout(() => {
      elements.copyButton.title = "Copy room link";
    }, 1200);
  } catch {
    elements.shareLink.select();
  }
});

elements.messageForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendMessage();
});

elements.messageInput.addEventListener("input", () => {
  resizeComposer();
  sendTyping(true);
  clearTimeout(state.typingTimer);
  state.typingTimer = setTimeout(() => sendTyping(false), 1300);
});

elements.messageInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});

window.addEventListener("beforeunload", () => {
  sendTyping(false);
  state.socket?.close(1000, "leaving");
});

updateRoomUrl();
connect();
resizeComposer();

function connect() {
  clearTimeout(state.reconnectTimer);

  if (state.socket && state.socket.readyState <= WebSocket.OPEN) {
    state.expectedClose = true;
    state.socket.close(1000, "switching rooms");
  }

  state.messages.clear();
  elements.messages.replaceChildren();
  elements.peopleList.replaceChildren();
  updateStatus("Connecting", "connecting");
  updateRoomHeader();

  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(`${protocol}//${location.host}/api/rooms/${state.room}/connect`);
  state.socket = socket;

  socket.addEventListener("open", () => {
    state.expectedClose = false;
    updateStatus("Online", "online");
    socket.send(
      JSON.stringify({
        type: "join",
        clientId: state.clientId,
        name: state.name,
        color: state.color
      })
    );
  });

  socket.addEventListener("message", (event) => {
    const data = JSON.parse(event.data);
    receive(data);
  });

  socket.addEventListener("close", () => {
    if (state.expectedClose) {
      state.expectedClose = false;
      return;
    }
    updateStatus("Reconnecting", "offline");
    state.reconnectTimer = setTimeout(connect, 1800);
  });

  socket.addEventListener("error", () => {
    updateStatus("Connection issue", "offline");
  });
}

function receive(data) {
  if (data.type === "history") {
    for (const message of data.messages) renderMessage(message);
  }

  if (data.type === "message" || data.type === "system") {
    renderMessage(data.message);
  }

  if (data.type === "presence") {
    renderPeople(data.participants);
    renderTyping(data.typing);
  }
}

function sendMessage() {
  const text = elements.messageInput.value.trim();
  if (!text || !state.socket || state.socket.readyState !== WebSocket.OPEN) return;

  state.socket.send(JSON.stringify({ type: "message", text }));
  elements.messageInput.value = "";
  resizeComposer();
  sendTyping(false);
  elements.messageInput.focus();
}

function sendTyping(active) {
  if (!state.socket || state.socket.readyState !== WebSocket.OPEN) return;
  if (state.typingSent === active) return;

  state.typingSent = active;
  state.socket.send(JSON.stringify({ type: "typing", active }));
}

function renderMessage(message) {
  if (state.messages.has(message.id)) return;
  state.messages.set(message.id, message);

  const item = document.createElement("article");
  item.className = "message";
  if (message.system) item.classList.add("system");
  if (!message.system && message.sender === state.name) item.classList.add("own");

  const avatar = document.createElement("span");
  avatar.className = "avatar";
  avatar.style.background = message.color;

  const bubble = document.createElement("div");
  bubble.className = "message-bubble";

  if (message.system) {
    const text = document.createElement("p");
    text.className = "text";
    text.textContent = message.text;
    bubble.append(text);
    item.append(bubble);
  } else {
    const meta = document.createElement("div");
    meta.className = "meta";

    const sender = document.createElement("span");
    sender.className = "sender";
    sender.textContent = message.sender;
    sender.style.color = message.color;

    const time = document.createElement("span");
    time.className = "time";
    time.textContent = formatTime(message.createdAt);

    const text = document.createElement("p");
    text.className = "text";
    text.textContent = message.text;

    meta.append(sender, time);
    bubble.append(meta, text);

    if (item.classList.contains("own")) {
      item.append(bubble, avatar);
    } else {
      item.append(avatar, bubble);
    }
  }

  elements.messages.append(item);
  elements.messages.scrollTop = elements.messages.scrollHeight;
}

function renderPeople(participants) {
  elements.onlineCount.textContent = String(participants.length);
  elements.peopleList.replaceChildren(
    ...participants.map((participant) => {
      const item = document.createElement("li");
      item.className = "person";

      const avatar = document.createElement("span");
      avatar.className = "avatar";
      avatar.style.background = participant.color;

      const name = document.createElement("span");
      name.textContent = participant.name;

      item.append(avatar, name);
      return item;
    })
  );
}

function renderTyping(typing) {
  const names = typing.map((entry) => entry.name).filter((name) => name !== state.name);

  if (names.length === 0) {
    elements.typing.textContent = "";
    return;
  }

  if (names.length === 1) {
    elements.typing.textContent = `${names[0]} is typing`;
  } else if (names.length === 2) {
    elements.typing.textContent = `${names[0]} and ${names[1]} are typing`;
  } else {
    elements.typing.textContent = `${names.length} people are typing`;
  }
}

function updateStatus(label, mode) {
  elements.status.className = `status ${mode}`;
  elements.status.lastChild.textContent = ` ${label}`;
}

function updateRoomHeader() {
  elements.roomTitle.textContent = state.room;
  elements.roomInput.value = state.room;
  elements.shareLink.value = `${location.origin}${location.pathname}?room=${state.room}`;
}

function updateRoomUrl() {
  const url = new URL(location.href);
  url.searchParams.set("room", state.room);
  history.replaceState({}, "", url);
  updateRoomHeader();
}

function resizeComposer() {
  elements.messageInput.style.height = "auto";
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, 150)}px`;
}

function saveProfile() {
  localStorage.setItem(
    "cloud-chat-profile",
    JSON.stringify({
      name: state.name,
      room: state.room,
      color: state.color
    })
  );
}

function readProfile() {
  try {
    const profile = JSON.parse(localStorage.getItem("cloud-chat-profile") || "{}");
    return {
      name: normalizeName(profile.name || `Guest ${Math.floor(100 + Math.random() * 900)}`),
      room: normalizeRoom(profile.room || "general"),
      color: /^#[0-9a-f]{6}$/i.test(profile.color) ? profile.color : "#2563eb"
    };
  } catch {
    return {
      name: `Guest ${Math.floor(100 + Math.random() * 900)}`,
      room: "general",
      color: "#2563eb"
    };
  }
}

function normalizeName(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 32) || `Guest ${Math.floor(100 + Math.random() * 900)}`;
}

function normalizeRoom(value) {
  return (
    String(value || "general")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "general"
  );
}

function roomFromLocation() {
  return normalizeRoom(new URLSearchParams(location.search).get("room") || "");
}

function formatTime(value) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}
