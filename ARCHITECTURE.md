# Architecture

One Node program runs the API, the WebSocket hub, the simulator and the web app. The live site runs two copies of it, joined by Redis. Postgres is the only source of truth.

```mermaid
flowchart TB
  phone["Web app (React)"]
  subgraph server["Node server (two copies on the live site)"]
    api["API: login, predictions, chat, ask"]
    hub["WebSocket hub"]
    runner["Match runner: simulator + scoring engine"]
    bus["Message bus"]
    ai["AI client: budget, timeouts, fallback"]
  end
  pg[("Postgres")]
  redis[("Redis: passes messages between the servers")]
  llm["Gemini, then Groq"]
  phone <-->|HTTPS| api
  hub -->|balls, chat, leaderboard| phone
  runner -->|1. save| pg
  runner -->|2. publish| bus
  api --> bus --> hub
  bus <--> redis
  api <--> pg
  runner -. over plan .-> ai
  api --> ai <--> llm
```

## The life of a ball

1. When an over starts, the runner **locks predictions** by updating the `games` row.
2. Only then does it **decide the over's balls**, using the operating system's secure randomness. Nobody can predict a result that already exists.
3. For each ball, one transaction claims the next `seq`, stores the ball, and scores predictions if the over ended. All of it is saved, or none of it.
4. After the save, the ball goes on the bus and the hub sends it to every fan.
5. The commentary line follows as its own message, so AI can never delay a score.

`shared/cricket/engine.ts` is a pure function: old state + one ball = new state. The server and the browser run the same code, and a test proves they build the same scorecard.

## How a reconnecting fan gets missed balls

The phone sends the last `seq` it saw. The hub holds the replay window in memory, so "send the missed balls" and "join the live list" are one uninterrupted step. JavaScript runs one thing at a time, so no live ball can slip in between. Each connection also remembers the last `seq` it was sent, which rules out repeats.

If balls travel through Redis and one is lost, the hub sees a jump in `seq` and reads the missing balls from Postgres before continuing.

If Redis stops completely, a server that has heard nothing for five seconds reads new balls from Postgres itself. Fans get them late, but they get them all.

## How the win chance is worked out

`shared/cricket/winChance.ts` works backwards. After the last ball the winner is known. One ball earlier, the chance is the average of what each possible ball would lead to, weighted by how often that kind of ball happens. Repeating that step reaches the first ball. The simulator uses the same odds, and a test plays 1,500 matches to check that the predictions come true about as often as they say. It uses only the public score, never the balls already decided for the over.

## How AI is stopped from inventing stats

- **Ask the match:** AI never writes the answer. It only chooses from a fixed list of lookups (`server/src/ai/lookups.ts`). Our code reads the database and writes the sentence. If no lookup fits, the app refuses.
- **Commentary and summaries:** AI does write these, so code checks them. Every number and player must appear in the facts, and a commentary line may not claim a six, four or wicket that did not happen. A failing text is replaced by a template.
- **Match context in commentary:** `shared/cricket/context.ts` works out up to three true sentences for each ball from the saved balls of that innings, such as "It ends a partnership of 28 off 26 balls". AI rewords one or two. Each part of a line may contain only that ball's numbers and the numbers of one of those sentences, never a mix of both. The same file works out the partnerships on the scorecard, so the two can never disagree.
- **Limits of the check:** it proves that a number is in the facts, not that the sentence uses it correctly. That is why answers to questions use the stricter method.
- **Key moments and player of the match:** no AI. `shared/cricket/story.ts` takes the win chance before and after each ball. The biggest changes are the key moments. Each change is added to the batter and taken from the bowler, or the other way round, and the highest total on the winning team is the player of the match. The win chance does not know how good each player is, so this measures what happened, not talent.

## Data model

| Table | Holds | Rules the database enforces |
| --- | --- | --- |
| `users` | Email, Argon2id hash, role | Unique email; role is fan or admin |
| `matches` | A channel such as `demo`, with `last_seq` | |
| `games` | Each game played on the channel, and the latest locked over | One unfinished game per match |
| `balls` | What happened, and the score after it | One ball per `(match_id, seq)` |
| `predictions` | Bucket, result, points | One per fan per over |
| `chat_messages` | Text and moderation result | Status is pending, allowed or blocked |
| `commentary`, `innings_summaries` | Text, and whether AI or a template wrote it | One per ball; one per innings |
| `login_attempts` | Recent wrong passwords, by a hash of email and address | One count per pair |
| `ai_usage` | Requests and tokens per day | |
| `leagues`, `league_members` | Private leagues and who is in them | Unique code; one membership per fan |
| `push_subscriptions`, `push_keys` | Phones that asked for alerts, and our signing keys | Alerts expire after an hour; one key pair |

## Security

- Passwords are hashed with Argon2id. Login takes the same work for unknown emails, and ten wrong passwords lock that email and address pair for 15 minutes. The count is in Postgres and rises before the password is checked, so neither a second server nor a burst of guesses gives extra tries.
- Sign-up does not check that the email address is real. The contract returns a token at once, and we never send email. The cost is that a forgotten password cannot be reset, and that someone could register an address that is not theirs.
- Tokens prove identity only. The role is read from the database on every request, so removing an admin works immediately. Sign-up ignores any `role` it is sent.
- All input is validated, all SQL is parameterised, and React escapes all text.
- A strict Content-Security-Policy allows scripts only from our own files. This protects the token, which lives in `localStorage` because the contract uses Bearer tokens.
- Requests are limited per address, chat per fan, AI per day, and WebSockets per address and in total. Behind a proxy the address comes from the one header the host fills in itself, because visitors can invent the others.
- We send wicket alerts to an address the visitor gives us, so only the known push services are accepted. Otherwise anyone could make our server call private addresses.
- League codes are 8 random characters from secure randomness, joining is rate limited, and only members can see a league's table.
- Strangers' words go to AI as data in a separate message. AI replies must match a fixed shape and can trigger nothing beyond choosing a lookup or a yes/no.

## Trade-offs

| Choice | Gain | Cost |
| --- | --- | --- |
| Simulator inside the API server | One thing to run and pay for | A restart can pause the match for a few seconds. It resumes from the last saved ball |
| Replay window in memory | Simple, provably gap-free | About 500 balls per match held on each server |
| A whole over's commentary in one request | About a sixth of the requests | AI sees the over early, so it is told never to hint at later balls |
| AI commentary only while someone watches | Much lower cost | Unwatched balls keep template lines. The last 12 are rewritten when a fan arrives. Innings summaries always use AI: two requests a game |
| Public answers shared for up to a second | About five times more requests a second on the same computer | A score read over HTTP can be a second old if Redis is away. Live balls are not affected |
| `seq` claimed with a compare-and-set | Two servers can never both bowl a ball | One extra row update per ball |

## Two servers

With `REDIS_URL` set, any number of servers can run. A Postgres advisory lock chooses the one that bowls, and if it stops another takes over. A server that crashes loses the lock at once. A server that freezes does not hang up, so Postgres closes the lock's connection after 10 silent seconds. If the frozen server then wakes up, it cannot repeat a ball, because the next `seq` is already taken. Balls, chat and fan counts travel over Redis, and request limits are counted there, so a visitor has one allowance and not one per server. If Redis is away, requests are let through without those limits, because scores matter more, while login attempts and chat are still limited. Only the cap on WebSockets is counted by each server.

## A rush of visitors

- **Shared reads.** The match, balls, table, chat and summaries are the same for everyone. Each server reads them from Postgres once per change, however many people ask (`server/src/match/cache.ts`). An answer is dropped as soon as anything happens in the match, so nobody is shown an old score.
- **A separate lane for the match.** The simulator has its own database connections, so visitors waiting for theirs cannot hold up a ball.
- **Nothing waits forever.** Every database call gives up after 8 seconds, even if the database has vanished.

## Looking after it

- `/api/health` says the server is on. `/api/status` says the match is moving, and answers 503 if no ball came for 30 seconds. `.github/workflows/watch.yml` checks it on a schedule. We ask for twice an hour, but GitHub runs free schedules late, in practice every few hours, so a paid product would use a proper uptime service.
- The match writes about 10 MB a day. Once an hour, the ball by ball record of all but the last 500 games is deleted, with chat older than a week. Results, points and accounts stay. `KEEP_GAMES` changes the number, and 0 turns it off.
- Every push runs the tests, GitHub's CodeQL security scan, and a check of our packages for known holes.

## What breaks first at 100,000 fans

1. **Connections.** Each server accepts 5,000 fans, a deliberate cap. 100,000 fans need at least 20 servers behind Redis.
2. **Sending.** One ball of about 700 bytes to 100,000 fans every 2.5 seconds is about 40,000 messages and 28 MB a second in total. Shorter messages and compression would help.
3. **The reconnect rush.** After an outage everyone returns at once. Replay comes from memory, phones wait a random time before retrying, and page loads share one database read, so what is left is the work of answering each request. A CDN keeping these answers for a second would take most of it.
4. **Chat.** With thousands of messages a second, nobody can read it and every message goes to everyone. It would need rooms.
