import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';
import type { MatchEvent } from '../../../shared/events.js';

/** Messages between parts of the server, and between servers when Redis is on. */
export type BusMessage =
  | { kind: 'event'; event: MatchEvent }
  /** Asks whichever server runs the match to bowl the next few balls early. */
  | { kind: 'bowl-now'; matchId: string; balls: number }
  /** How many fans one server has connected, so all servers know the total. */
  | { kind: 'presence'; serverId: string; matchId: string; online: number };

export interface Bus {
  publish(message: BusMessage): void;
  subscribe(listener: (message: BusMessage) => void): void;
  close(): Promise<void>;
}

/** For anything a request waits on: if Redis is away, fail fast instead of holding the visitor up. */
export function quickRedis(url: string, onError: (error: Error) => void): Redis {
  // Family 0 accepts IPv4 and IPv6. Railway's private network may use either.
  const redis = new Redis(url, { family: 0, enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 1_000 });
  redis.on('error', onError);
  return redis;
}

export class LocalBus implements Bus {
  private readonly emitter = new EventEmitter();
  publish(message: BusMessage) { this.emitter.emit('message', message); }
  subscribe(listener: (message: BusMessage) => void) { this.emitter.on('message', listener); }
  async close() { this.emitter.removeAllListeners(); }
}

const CHANNEL = 'krikbuzz:bus';

/**
 * Delivers to this server's own fans directly and to other servers through
 * Redis. If Redis goes down, fans on the server running the match lose nothing.
 */
export class RedisBus extends LocalBus {
  private readonly origin = randomUUID();
  private readonly pub: Redis;
  private readonly sub: Redis;

  constructor(url: string, private readonly onError: (error: Error) => void) {
    super();
    this.pub = quickRedis(url, onError);
    this.sub = new Redis(url, { family: 0 });
    this.sub.on('error', onError);
    this.sub.subscribe(CHANNEL).catch(onError);
    this.sub.on('message', (_channel, raw) => {
      const { origin, message } = JSON.parse(raw) as { origin: string; message: BusMessage };
      if (origin !== this.origin) super.publish(message);
    });
  }

  override publish(message: BusMessage) {
    super.publish(message);
    this.pub.publish(CHANNEL, JSON.stringify({ origin: this.origin, message })).catch(this.onError);
  }

  override async close() {
    await super.close();
    this.pub.disconnect();
    this.sub.disconnect();
  }
}
