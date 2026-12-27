# Changelog

What changed and when, newest first. Dates are in Indian time. Anything changed after the submission will be added at the top, so it is always clear what is new. The full detail is in the [commit history](https://github.com/MohanAdabala0/krikbuzz-live/commits/main).

## 27 December 2026

- Ask now looks like a chat: your questions on the right, the answers on the left. The conversation stays when you change tabs.
- In Ask and Chat, the box and its button stay on screen while you scroll. A long spoken question scrolls inside the box, and swiping past the last message moves the page.
- The admin's "Bowl 6 quick balls" button moved to the top of the page.
- Added this changelog, and the admin test login in the README.
- AI now writes innings summaries only while someone is watching, to stay inside the free daily limit. The first visitor gets the latest one rewritten by AI.
- The README explains the AI limit, and why we stay on the free plan.

## 26 December 2026

**Added**
- The last 5 matches, one tap from the scoreboard, with the details of each.
- Commentary read aloud in two voices, with a Listen button.
- An hourly cleanup that keeps the ball by ball record of the last 500 matches. Results and points are never deleted.

**Changed**
- The scorecard shows its tables before the graphs.
- AI writes the innings summaries even when nobody is watching.

**Fixed**
- Commentary could mention a required run rate before there was a target.
- Closing a window did not give keyboard focus back to the button that opened it.

## 25 December 2026

**Added**
- Two servers that share balls, request limits and login attempts.
- Commentary that tells the story of the match, and partnerships in the scorecard.
- Key moments, player of the match, and a comparison with the other team at the same stage of a chase.
- A profile with points, and a list of past picks.
- `/api/status`, a scheduled check of the live site, and a security scan on every push.

**Changed**
- Visitors share database reads, so one computer answers about five times more requests a second.
- New colours, a header that stays in place, and no wicket alert while the match is on screen.

**Fixed**
- A server that froze could stop the match. Another one now takes over in about 10 seconds.
- Losing a database connection at the wrong moment could stop a server.
- Log in opened the sign-up form, and prediction results vanished too quickly.
- Some AI requests were dropped before they were sent.

## 24 December 2026

**Added**
- The first version: scoring engine, match simulator, live balls with replay after a lost connection, accounts, predictions, leaderboard, chat, AI commentary, "Ask the match" and the mobile web app with an offline scorecard.
- Win chance with graphs, wicket alerts, friends leagues, and a summary of what a returning fan missed.

**Fixed**
- Visitors shared one request limit, because the server read the address of the host's proxy.
