import type { FastifyReply } from 'fastify';

interface Entry { version: number; at: number; value: Promise<unknown> }

const MAX_AGE_MS = 1_000;
const MAX_ENTRIES = 100;

/**
 * Lets everyone who asks the same public question share one trip to the database.
 *
 * An answer is dropped as soon as anything happens in the match, so nobody is shown
 * an old score. It also lasts a second at most, in case news of a change never arrives.
 */
export class ReadCache {
  private readonly entries = new Map<string, Entry>();

  /** `versionOf` must give a new number each time something happens in the match. */
  constructor(private readonly versionOf: (matchId: string) => number) {}

  read<T>(matchId: string, question: string, load: () => Promise<T>): Promise<T> {
    const key = `${question} ${matchId}`;
    const version = this.versionOf(matchId);
    const known = this.entries.get(key);
    if (known && known.version === version && Date.now() - known.at < MAX_AGE_MS) return known.value as Promise<T>;

    // Visitors choose part of the key, so without a limit they could fill our memory.
    if (this.entries.size >= MAX_ENTRIES) this.entries.clear();
    // The promise is kept, not its result, so people who ask while it loads share it too.
    const value = load();
    const entry = { version, at: Date.now(), value };
    this.entries.set(key, entry);
    value.catch(() => { if (this.entries.get(key) === entry) this.entries.delete(key); });
    return value;
  }

  /** The same, as ready-to-send text, so a long answer is written out once and not once per visitor. */
  async send(reply: FastifyReply, matchId: string, question: string, load: () => Promise<object>): Promise<string> {
    const text = await this.read(matchId, question, async () => JSON.stringify(await load()));
    void reply.type('application/json; charset=utf-8');
    return text;
  }
}
