# Krikbuzz Live

A live cricket match centre for your phone. A simulated T20 match runs all day, and every ball reaches every fan in well under a second. Fans can predict the next over, chat, and ask questions that are answered only from the match's own data.

**Live link:** https://krikbuzz-live-production-bf23e39c.up.railway.app

**What changed and when:** [CHANGELOG.md](CHANGELOG.md)

## Run it on your computer

You need Node 22 or newer and Postgres 15 or newer.

```sh
createdb krikbuzz
npm install
cp .env.example .env        # then set DATABASE_URL and JWT_SECRET
npm run dev:server          # API, WebSocket and simulator on port 8080
npm run dev:web             # in a second terminal: the web app, on the address it prints
```

The server creates its own tables when it starts. AI keys are optional: without them the app uses template commentary, keyword matching for questions, and word rules for chat.

| Command | What it does |
| --- | --- |
| `npm run build` then `npm start` | Runs the app the way the live site does |
| `npm test` | All tests. Needs Postgres and Redis; see `.github/workflows/test.yml` |
| `npm run typecheck` | Checks types in the server and the web app |
| `npm run loadtest -- <url> 50 60` | 50 fans for 60 seconds, some losing their connection. Prints PASS or FAIL |
| `npm run livecheck -- <url>` | Checks every contract endpoint on a running site. Creates one "Test fan" account |

## Test logins

| Role | Email | Password |
| --- | --- | --- |
| Fan | `fan@example.com` | `cricket-fan-2026` |
| Admin | `admin@example.com` | _added before submission_ |

These logins are public on purpose, and protect nothing private. The admin's only extra power is to bowl up to 6 balls early. Anyone can also create a fan account in the app.

## Feature status

| | Requirement | Status |
| --- | --- | --- |
| M1 | Auth and roles | Done |
| M2 | Live feed and correct scorecard | Done |
| M3 | Realtime with reconnect replay | Done. 50 fans with reconnects on the live link: no ball lost, and every ball within a second in the latest runs |
| M4 | Predictions and leaderboard | Done |
| M5 | Fan chat, rate limit, moderation | Done. Word rules first, then AI |
| M6 | AI commentary and Ask the match | Done, with Gemini. Lines explain what a ball means for the match, from facts our code works out. A template line is used when AI is slow or its line fails the fact check |
| M7 | Mobile UI, states, accessibility | Done |
| G1 | Two servers with Redis | Done. The live link runs two servers |
| G2 | AI innings summary | Done, with Gemini |
| Bonus | Wicket push notifications | Done. Tried on a real phone, where alerts arrive even with the app closed |
| Bonus | Offline scorecard (PWA) | Done |
| Bonus | Voice "Ask the match" | Done, in browsers with speech recognition. The words appear as you speak, and you can correct them before sending |
| Extra | Commentary read aloud, in two voices | Done, in browsers that can speak. Tap Listen on the scoreboard. It skips balls to stay with the live score |
| Extra | Win-chance meter and match graphs | Done. Worked out from the score, not by AI |
| Extra | Partnerships in the scorecard | Done |
| Extra | Key moments and player of the match | Done. The balls that moved the win chance most, and the player who added most to it. Maths, not AI |
| Extra | Last 5 matches | Done. One tap from the scoreboard opens the results. Tapping one shows both teams' best players, the player of the match, key moments and the full scorecard |
| Extra | Chase comparison | Done. How the first team stood after the same number of balls |
| Extra | "While you were away" summary | Done |
| Extra | Private friends leagues with a join code | Done |
| Extra | `GET /api/status`: is the match really moving? | Done. A scheduled job looks at it every few hours and emails us if the match has stopped |

## API

All bodies are JSON. Errors look like `{ "error": { "code": "OVER_LOCKED", "message": "..." } }`.

| Endpoint | Who | Notes |
| --- | --- | --- |
| `GET /api/health` | anyone | `{ "status": "ok" }` |
| `GET /api/ai` | anyone | How many AI requests worked, were refused or were too slow since the server started, and the last commentary lines that failed the fact check |
| `POST /api/auth/signup`, `POST /api/auth/login` | anyone | Returns `token` and `user`. Send the token as `Authorization: Bearer <token>` |
| `GET /api/matches`, `GET /api/matches/:id` | anyone | The second includes the full scorecard |
| `GET /api/matches/:id/balls?since=<seq>` | anyone | Every ball after `since`, oldest first |
| `WS /ws?matchId=<id>&since=<seq>` | anyone | Missed balls first, then live ones |
| `POST /api/matches/:id/predictions` | fan | `{ innings, over, bucket }`. 409 if the over has started or was already predicted |
| `GET /api/matches/:id/predictions` | fan | Your last 20 picks with results, and your place in the table |
| `GET /api/matches/:id/leaderboard` | anyone | Top 20 |
| `POST /api/matches/:id/chat` | fan | `{ text }`. 422 if blocked, 429 if too fast |
| `GET /api/matches/:id/chat` | anyone | Recent messages |
| `GET /api/matches/:id/summaries` | anyone | Innings summaries with 3 highlights |
| `GET /api/matches/:id/results`, `.../results/:game` | anyone | The last 5 finished matches, and one of them ball by ball |
| `POST /api/matches/:id/ask` | anyone | `{ question }` gives `{ answer }` |
| `GET /api/matches/:id/catch-up?since=<seq>` | anyone | What a returning fan missed |
| `POST /api/matches/:id/alerts`, `.../alerts/off` | anyone | Wicket alerts for one hour. The body is the browser's push subscription |
| `GET /api/push/key` | anyone | The public key browsers need to subscribe |
| `GET`, `POST /api/matches/:id/leagues` | fan | Your leagues, or start one with `{ name }` |
| `POST /api/leagues/join` | fan | `{ code }` |
| `GET /api/leagues/:id/leaderboard`, `POST /api/leagues/:id/leave` | member | |
| `POST /api/matches/:id/simulate` | admin | Bowls up to 6 balls early |

Choices where the brief left room:

- `over` counts from 1. `GET /api/matches/:id` returns `nextOver`, the over that can be predicted now.
- Any over that has not started can be predicted. If it is never bowled, the prediction is cancelled without a score.
- The "next" bucket means a neighbour, so when 6-10 comes up, both 0-5 and 11+ earn 3.
- An over's runs include extras.
- Replay covers the current game and the one before it (up to about 20 minutes). If a client asks for older balls, the reply says `truncated: true`.

## AI has a free daily limit

We use Gemini's free tier, which allows about 500 requests a day and 15 a minute. To make that last, AI writes commentary and innings summaries only while someone is watching, and commentary may use at most 350 requests a day. The rest is kept for questions, chat and summaries.

**Why we have not moved to a paid plan:** Google asks for a prepayment of ₹1,000 that cannot be refunded, which is a lot for a student project. We chose to build the app so that it does not depend on AI. A paid key can be added later without changing any code.

If the limit runs out, the match goes on:

| Feature | Without AI |
| --- | --- |
| Commentary | A standard template line. Lines written by AI are marked "AI" |
| Innings summary | A template with the same facts |
| Ask the match | We match keywords in the question. Answers always come from the stored balls, with or without AI |
| Chat | Stricter word rules check each message |
| Scores, predictions, leaderboards, win chance, key moments | No change. They never use AI |

The limit starts again at midnight in California, which is 1:30 PM in India in winter. With a paid key, raise `AI_DAILY_COMMENTARY`.

## AI usage log

Claude (Opus 5.6) wrote the code, tests and documents, working from Mohan's goals, decisions and testing on real phones. [AI_USAGE.md](AI_USAGE.md) lists what was done each day, how it was checked, and what AI does inside the app.

## How it works

See [ARCHITECTURE.md](ARCHITECTURE.md) for the diagram, the data model, security and trade-offs.
