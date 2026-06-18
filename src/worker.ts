import { DurableObject } from "cloudflare:workers";

export interface Env {
  ASSETS: Fetcher;
  CHAT_ROOM: DurableObjectNamespace<ChatRoom>;
}

type ClientMessage =
  | {
      type: "join";
      name?: string;
      color?: string;
    }
  | {
      type: "message";
      text?: string;
    }
  | {
      type: "typing";
      active?: boolean;
    };

type ChatMessage = {
  id: string;
  room: string;
  sender: string;
  color: string;
  text: string;
  createdAt: string;
  system?: boolean;
};

type Participant = {
  id: string;
  name: string;
  color: string;
  joinedAt: string;
};

type PresenceEvent = {
  type: "presence";
  participants: Participant[];
  typing: Array<{ id: string; name: string }>;
};

type HistoryEvent = {
  type: "history";
  room: string;
  messages: ChatMessage[];
};

type MessageEvent = {
  type: "message";
  message: ChatMessage;
};

type SystemEvent = {
  type: "system";
  message: ChatMessage;
};

type ErrorEvent = {
  type: "error";
  message: string;
};

type ServerEvent = PresenceEvent | HistoryEvent | MessageEvent | SystemEvent | ErrorEvent;

const ROOM_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const MAX_HISTORY = 100;
const MAX_TEXT_LENGTH = 1000;
const DEFAULT_ROOM = "general";
const COLORS = ["#2563eb", "#0f766e", "#be123c", "#7c3aed", "#b45309", "#15803d", "#c2410c", "#0369a1"];

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/rooms/")) {
      const route = parseRoomRoute(url.pathname);

      if (!route) {
        return json({ error: "Room names can use lowercase letters, numbers, and hyphens." }, 400);
      }

      const roomId = env.CHAT_ROOM.idFromName(route.room);
      const room = env.CHAT_ROOM.get(roomId);
      return room.fetch(request);
    }

    if (url.pathname === "/api/health") {
      return json({ ok: true, service: "cloudflare-chat-app" });
    }

    return env.ASSETS.fetch(request);
  }
};

export class ChatRoom extends DurableObject<Env> {
  private roomName = DEFAULT_ROOM;
  private history: ChatMessage[] = [];
  private clients = new Map<WebSocket, Participant>();
  private typing = new Map<string, string>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const route = parseRoomRoute(url.pathname);

    if (!route) {
      return json({ error: "Invalid chat room." }, 400);
    }

    this.roomName = route.room;
    await this.loadHistory();

    if (route.action === "history") {
      return json({ room: this.roomName, messages: this.history });
    }

    if (route.action === "meta") {
      return json({
        room: this.roomName,
        participants: this.getParticipants(),
        messages: this.history.length
      });
    }

    if (route.action !== "connect") {
      return json({ error: "Unknown chat route." }, 404);
    }

    if (request.headers.get("Upgrade") !== "websocket") {
      return json({ error: "Expected a WebSocket connection." }, 426);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.handleSession(server);

    return new Response(null, {
      status: 101,
      webSocket: client
    });
  }

  private async loadHistory() {
    if (this.history.length > 0) return;

    const stored = await this.ctx.storage.get<ChatMessage[]>("history");
    this.history = Array.isArray(stored) ? stored : [];
  }

  private handleSession(socket: WebSocket) {
    socket.accept();

    const guestNumber = this.clients.size + 1;
    const participant: Participant = {
      id: crypto.randomUUID(),
      name: `Guest ${guestNumber}`,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      joinedAt: new Date().toISOString()
    };

    this.clients.set(socket, participant);
    this.send(socket, {
      type: "history",
      room: this.roomName,
      messages: this.history
    });
    this.broadcastPresence();

    socket.addEventListener("message", async (event) => {
      await this.receive(socket, event.data);
    });

    socket.addEventListener("close", () => {
      this.disconnect(socket);
    });

    socket.addEventListener("error", () => {
      this.disconnect(socket);
    });
  }

  private async receive(socket: WebSocket, raw: string | ArrayBuffer) {
    const participant = this.clients.get(socket);
    if (!participant) return;

    let message: ClientMessage;
    try {
      message = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)) as ClientMessage;
    } catch {
      this.send(socket, { type: "error", message: "That message was not valid JSON." });
      return;
    }

    if (message.type === "join") {
      participant.name = cleanName(message.name);
      participant.color = cleanColor(message.color) ?? participant.color;
      this.broadcastPresence();

      const systemMessage = this.createMessage(`${participant.name} joined the room.`, "System", "#64748b", true);
      this.broadcast({ type: "system", message: systemMessage });
      return;
    }

    if (message.type === "typing") {
      if (message.active) {
        this.typing.set(participant.id, participant.name);
      } else {
        this.typing.delete(participant.id);
      }
      this.broadcastPresence();
      return;
    }

    if (message.type === "message") {
      const text = cleanMessage(message.text);
      if (!text) return;

      this.typing.delete(participant.id);
      const chatMessage = this.createMessage(text, participant.name, participant.color);
      this.history = [...this.history, chatMessage].slice(-MAX_HISTORY);
      await this.ctx.storage.put("history", this.history);
      this.broadcast({ type: "message", message: chatMessage });
      this.broadcastPresence();
    }
  }

  private disconnect(socket: WebSocket) {
    const participant = this.clients.get(socket);
    if (!participant) return;

    this.clients.delete(socket);
    this.typing.delete(participant.id);
    this.broadcastPresence();

    const systemMessage = this.createMessage(`${participant.name} left the room.`, "System", "#64748b", true);
    this.broadcast({ type: "system", message: systemMessage });
  }

  private createMessage(text: string, sender: string, color: string, system = false): ChatMessage {
    return {
      id: crypto.randomUUID(),
      room: this.roomName,
      sender,
      color,
      text,
      createdAt: new Date().toISOString(),
      system
    };
  }

  private broadcastPresence() {
    this.broadcast({
      type: "presence",
      participants: this.getParticipants(),
      typing: Array.from(this.typing, ([id, name]) => ({ id, name }))
    });
  }

  private getParticipants() {
    return Array.from(this.clients.values()).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  }

  private broadcast(event: ServerEvent) {
    for (const socket of this.clients.keys()) {
      this.send(socket, event);
    }
  }

  private send(socket: WebSocket, event: ServerEvent) {
    try {
      socket.send(JSON.stringify(event));
    } catch {
      this.disconnect(socket);
    }
  }
}

function parseRoomRoute(pathname: string): { room: string; action: "meta" | "history" | "connect" } | null {
  const parts = pathname.split("/").filter(Boolean);
  const room = parts[2] || DEFAULT_ROOM;
  const action = parts[3] || "meta";

  if (parts[0] !== "api" || parts[1] !== "rooms") return null;
  if (!ROOM_NAME_PATTERN.test(room)) return null;
  if (action !== "meta" && action !== "history" && action !== "connect") return null;

  return { room, action };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });
}

function cleanName(name: unknown) {
  const fallback = `Guest ${Math.floor(100 + Math.random() * 900)}`;
  if (typeof name !== "string") return fallback;
  const cleaned = name.trim().replace(/\s+/g, " ").slice(0, 32);
  return cleaned || fallback;
}

function cleanColor(color: unknown) {
  if (typeof color !== "string") return null;
  return /^#[0-9a-f]{6}$/i.test(color) ? color : null;
}

function cleanMessage(text: unknown) {
  if (typeof text !== "string") return "";
  return text.trim().replace(/\s+/g, " ").slice(0, MAX_TEXT_LENGTH);
}
