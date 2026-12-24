import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Provider } from '../src/ai/client.js';

export interface AiCall { purpose: string; data: any; key: string }
/** Return an object to answer with it as JSON, a number to fail with that status, or 'hang' to never answer. */
export type Reply = (call: AiCall) => object | number | 'hang';

/** A pretend AI service, so tests are free, repeatable, and can be made to fail on demand. */
export class FakeAi {
  readonly calls: AiCall[] = [];
  reply: Reply = () => 500;
  private server!: Server;

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const body = JSON.parse(raw);
        const call = {
          purpose: body.response_format.json_schema.name, data: JSON.parse(body.messages[1].content),
          key: String(req.headers.authorization),
        };
        this.calls.push(call);
        const answer = this.reply(call);
        if (answer === 'hang') return;
        if (typeof answer === 'number') {
          res.writeHead(answer, answer === 429 ? { 'retry-after': '60' } : {}).end();
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
          choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 10, completion_tokens: 5 },
        }));
      });
    });
    await new Promise<void>((resolve) => { this.server.listen(0, '127.0.0.1', resolve); });
    return this;
  }
  provider(name = 'fake'): Provider {
    const { port } = this.server.address() as AddressInfo;
    return { name, url: `http://127.0.0.1:${port}/`, key: name, model: 'fake' };
  }
  stop() { this.server.closeAllConnections(); this.server.close(); }
}
