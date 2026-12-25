import { randomUUID } from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import type { FastifyBaseLogger } from 'fastify';
import { type WebSocket, WebSocketServer } from 'ws';
import type { BallEvent, CommentaryEvent, HelloEvent, MatchEvent, PresenceEvent } from '../../../shared/events.js';
import type { Db } from '../db/pool.js';
import { ballsSince, listMatches, REPLAY_GAMES } from '../match/repo.js';
import type { Bus } from './bus.js';

const PING_MS = 25_000;
const PRESENCE_MS = 5_000;
/** No news for this long means Redis may be down, so look in the database instead. */
const QUIET_MS = 5_000;
const MAX_CONNECTIONS = 5_000;
const MAX_PER_IP = 200;
/** A phone this far behind is cut off. It reconnects and replays instead of eating our memory. */
const MAX_UNSENT_BYTES = 1_000_000;

interface Client {
  socket: WebSocket;
  ip: string;
  /** The last ball this fan was sent. Nothing at or below it is ever sent again. */
  lastSent: number;
  alive: boolean;
}

interface Room {
  matchId: string;
  clients: Set<Client>;
  /** Every ball that can be replayed, with its ready-to-send text. Always in order, with no gaps. */
  recent: { ball: BallEvent; json: string }[];
  lastSeq: number;
  /** Goes up with every event, so an answer worked out earlier can be recognised as old. */
  version: number;
  /** When we last heard of a ball. */
  lastBallAt: number;
  /** Makes incoming balls wait their turn while a gap is being repaired. */
  queue: Promise<void>;
  announcedOnline: number;
  /** Fans connected to each server, including this one. Old reports are ignored. */
  onlineByServer: Map<string, { online: number; at: number }>;
}

/**
 * Sends every ball to every fan of a match.
 *
 * Why a reconnecting fan cannot miss a ball: the replay window lives in memory,
 * so "send the missed balls" and "add the fan to the live list" happen in one
 * uninterrupted step. JavaScript runs one thing at a time, so no live ball can
 * slip in between the two.
 */
export class Hub {
  private readonly rooms = new Map<string, Room>();
  private readonly perIp = new Map<string, number>();
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: 1_024, perMessageDeflate: false });
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly serverId = randomUUID();
  private total = 0;
  /** Called when a match that nobody was watching gets a fan. */
  onFirstFan: (matchId: string, recent: readonly BallEvent[]) => void = () => {};

  constructor(
    private readonly db: Db,
    private readonly bus: Bus,
    private readonly log: FastifyBaseLogger,
    private readonly clientIp: (request: IncomingMessage) => string,
  ) {}

  async start(server: Server): Promise<void> {
    // Listen first, then load, so a ball bowled during loading waits in the queue.
    const loading: Promise<void>[] = [];
    for (const { id } of await listMatches(this.db)) {
      const room: Room = {
        matchId: id, clients: new Set(), recent: [], lastSeq: 0, version: 0, lastBallAt: Date.now(), queue: Promise.resolve(), announcedOnline: -1,
        onlineByServer: new Map(),
      };
      this.rooms.set(id, room);
      room.queue = this.fill(room);
      loading.push(room.queue);
    }
    this.bus.subscribe((m) => {
      if (m.kind === 'event') this.receive(m.event);
      if (m.kind === 'presence') {
        this.rooms.get(m.matchId)?.onlineByServer.set(m.serverId, { online: m.online, at: Date.now() });
      }
    });
    await Promise.all(loading);
    server.on('upgrade', (request, socket, head) => this.upgrade(request, socket, head));
    this.timers.push(
      setInterval(() => this.checkAlive(), PING_MS),
      setInterval(() => this.announcePresence(), PRESENCE_MS),
      setInterval(() => this.breakSilence(), 1_000),
    );
  }

  async stop(): Promise<void> {
    this.timers.forEach(clearInterval);
    // 1012 means "service restarting". Clients reconnect and replay.
    for (const room of this.rooms.values()) for (const c of room.clients) c.socket.close(1012, 'restarting');
    this.wss.close();
  }

  /** A short name for this server, so two of them can be told apart. */
  get name(): string {
    return this.serverId.slice(0, 8);
  }

  /** Changes whenever anything happens in the match. */
  version(matchId: string): number {
    return this.rooms.get(matchId)?.version ?? 0;
  }

  /** Fans watching a match, across every server. */
  online(matchId: string): number {
    const room = this.rooms.get(matchId);
    if (!room) return 0;
    let total = room.clients.size;
    for (const [id, report] of room.onlineByServer) {
      if (id !== this.serverId && Date.now() - report.at < 3 * PRESENCE_MS) total += report.online;
    }
    return total;
  }

  private receive(event: MatchEvent): void {
    const room = this.rooms.get(event.matchId);
    if (!room) return;
    room.version += 1;
    room.queue = room.queue
      .then(async () => {
        if (event.type !== 'ball') {
          if (event.type === 'commentary') this.attachCommentary(room, event);
          return this.sendAll(room, JSON.stringify(event));
        }
        if (event.seq <= room.lastSeq) return;
        // Redis does not promise delivery. A jump in seq means a ball was lost: fetch it.
        if (event.seq > room.lastSeq + 1 && room.lastSeq > 0) await this.fill(room);
        else this.addBall(room, event);
      })
      .catch((err: unknown) => this.log.error({ err }, 'could not pass an event on to fans'));
  }

  /** Reads every ball we do not have yet from the database. */
  private async fill(room: Room): Promise<void> {
    const { balls } = await ballsSince(this.db, room.matchId, room.lastSeq);
    for (const ball of balls) this.addBall(room, ball);
  }

  /** Keeps balls coming to this server's fans when another server bowls and Redis between us is down. */
  private breakSilence(): void {
    for (const room of this.rooms.values()) {
      if (room.clients.size === 0 || Date.now() - room.lastBallAt < QUIET_MS) continue;
      room.queue = room.queue.then(() => this.fill(room))
        .catch((err: unknown) => this.log.warn({ err }, 'could not check for missed balls'));
    }
  }

  private addBall(room: Room, ball: BallEvent): void {
    if (ball.seq <= room.lastSeq) return;
    const json = JSON.stringify(ball);
    const newGame = room.recent.at(-1)?.ball.game !== ball.game;
    room.recent.push({ ball, json });
    if (newGame) room.recent = room.recent.filter((r) => r.ball.game > ball.game - REPLAY_GAMES);
    room.lastSeq = ball.seq;
    room.version += 1;
    room.lastBallAt = Date.now();
    for (const client of room.clients) {
      if (client.lastSent >= ball.seq) continue;
      client.lastSent = ball.seq;
      this.send(client, json);
    }
  }

  /** Replayed balls then arrive with their commentary already on them. */
  private attachCommentary(room: Room, { seq, text, source }: CommentaryEvent): void {
    const entry = room.recent[seq - (room.recent[0]?.ball.seq ?? 0)];
    if (entry?.ball.seq !== seq) return;
    entry.ball = { ...entry.ball, commentary: { text, source } };
    entry.json = JSON.stringify(entry.ball);
  }

  private sendAll(room: Room, json: string): void {
    for (const client of room.clients) this.send(client, json);
  }

  private send(client: Client, json: string): void {
    if (client.socket.readyState !== client.socket.OPEN) return;
    if (client.socket.bufferedAmount > MAX_UNSENT_BYTES) return client.socket.terminate();
    client.socket.send(json);
  }

  private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    socket.on('error', () => socket.destroy());
    const refuse = (status: string) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };

    let url: URL;
    try {
      url = new URL(request.url ?? '/', 'http://localhost');
    } catch {
      return refuse('400 Bad Request');
    }
    if (url.pathname !== '/ws') return refuse('404 Not Found');
    const room = this.rooms.get(url.searchParams.get('matchId') ?? '');
    if (!room) return refuse('404 Not Found');
    const rawSince = url.searchParams.get('since');
    if (rawSince && !/^\d{1,15}$/.test(rawSince)) return refuse('400 Bad Request');

    const ip = this.clientIp(request);
    const fromIp = this.perIp.get(ip) ?? 0;
    if (this.total >= MAX_CONNECTIONS) return refuse('503 Service Unavailable');
    if (fromIp >= MAX_PER_IP) return refuse('429 Too Many Requests');

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.join(room, ws, ip, rawSince ? Number(rawSince) : null);
    });
  }

  private join(room: Room, socket: WebSocket, ip: string, since: number | null): void {
    this.total += 1;
    this.perIp.set(ip, (this.perIp.get(ip) ?? 0) + 1);

    const oldestSeq = room.recent[0]?.ball.seq ?? room.lastSeq + 1;
    // Without `since`, or with one from the future, the fan starts from now.
    const from = since === null || since > room.lastSeq ? room.lastSeq : since;
    const client: Client = { socket, ip, lastSent: room.lastSeq, alive: true };

    const hello: HelloEvent = {
      type: 'hello', matchId: room.matchId, server: this.name, lastSeq: room.lastSeq, oldestSeq, truncated: from < oldestSeq - 1,
    };
    socket.send(JSON.stringify(hello));
    // seq has no gaps, so the first missed ball's place in the list is simple arithmetic.
    for (let i = Math.max(0, from + 1 - oldestSeq); i < room.recent.length; i++) {
      socket.send(room.recent[i]!.json);
    }
    const firstFan = this.online(room.matchId) === 0;
    room.clients.add(client);
    if (firstFan) this.onFirstFan(room.matchId, room.recent.map((r) => r.ball));

    socket.on('pong', () => { client.alive = true; });
    // Fans only listen here. Chat and predictions go through the API, where they are checked.
    socket.on('message', () => {});
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      room.clients.delete(client);
      this.total -= 1;
      const left = (this.perIp.get(ip) ?? 1) - 1;
      if (left > 0) this.perIp.set(ip, left);
      else this.perIp.delete(ip);
    });
  }

  /** Finds phones that vanished without saying goodbye. */
  private checkAlive(): void {
    for (const room of this.rooms.values()) {
      for (const client of room.clients) {
        if (!client.alive) { client.socket.terminate(); continue; }
        client.alive = false;
        client.socket.ping();
      }
    }
  }

  private announcePresence(): void {
    for (const room of this.rooms.values()) {
      this.bus.publish({
        kind: 'presence', serverId: this.serverId, matchId: room.matchId, online: room.clients.size,
      });
      const online = this.online(room.matchId);
      if (online === room.announcedOnline) continue;
      room.announcedOnline = online;
      const event: PresenceEvent = { type: 'presence', matchId: room.matchId, online };
      this.sendAll(room, JSON.stringify(event));
    }
  }
}
