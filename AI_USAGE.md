# AI usage log

This project was built with AI help, as the contest allows. This file says plainly what AI did.

| Date | Tool | What it did | How it was checked |
| --- | --- | --- | --- |
| 24 Dec 2026 | Claude (Opus 5.6) | Wrote the plan from the problem statement, checked hosting and AI prices, and wrote the first version of the whole app: scoring engine, simulator, server, tests, web app and documents | 107 automatic tests, a local 50-fan load test, and automated accessibility checks in a real browser |
| 24 Dec 2026 | Claude (Opus 5.6) | Tested the live site. Found that visitors shared a few request limits, because the server read the address of the host's proxy instead of the visitor's, and that a fan who joined just after an over began was offered a closed over. Tested the real AI model and found that one slow reply paused all AI for several seconds. Fixed all three and wrote a script that checks every endpoint on a running site | 128 automatic tests, and the script and 50-fan test run against the live site |
| 24 Dec 2026 | Claude (Opus 5.6) | At Mohan's request, made every optional item part of the plan and added three features: a win-chance meter with graphs, a catch-up summary, and friends leagues. Also added wicket alerts and spoken answers | 159 automatic tests, 1,500 simulated matches to check the win chance, and a real browser with pretend push and microphone |
| 25 Dec 2026 | Claude (Opus 5.6) | Tested the live site on two servers after Mohan added Redis and the second server. Found that each server kept its own request limits and wrong-password counts, which gave a visitor extra tries, and made both shared | 163 automatic tests, and the endpoint script and 50-fan test against the live site |
| 25 Dec 2026 | Claude (Opus 5.6) | Fixed what Mohan found while testing on a phone: Log in opened the sign-up form, prediction results vanished in a moment, voice questions were sent before they could be checked, and allowing alerts was unclear. Added a match summary to Ask, a list of past picks, and a new colour scheme. A test that failed now and then led to a real bug: some AI requests were dropped unsent, because the time allowed for them was not a whole number of milliseconds | 165 automatic tests, and a browser walk through each changed screen in light and dark with accessibility checks |
| 25 Dec 2026 | Claude (Opus 5.6) | Second round of Mohan's phone feedback: a header that stays in place, a profile with points and a proper goodbye on logging out, picks kept while a fan signs up, a clear button for questions, and no wicket alert while the match is on screen | 165 automatic tests, and a browser walk in light and dark with accessibility checks, including alerts with the page open and closed |
| 25 Dec 2026 | Claude (Opus 5.6) | Checked the submission: searched the whole history for secrets, ran a fresh copy from the README, fixed `npm start` not reading `.env`, and brought the documents up to date | A fresh clone, every endpoint on the live site, and the 50-fan test |
| 25 Dec 2026 | Claude (Opus 5.6) | Added two things a friend of Mohan's asked for after trying the app: commentary that tells the story of the match, and a partnerships section in the scorecard. Code works out the facts and AI only rewords them | 176 automatic tests, one of which adds up the partnerships of 200 simulated innings and compares them with the scorecard, plus a read through live AI lines |
| 25 Dec 2026 | Claude (Opus 5.6) | Reviewed the app as a cricket board's analyst would. Mohan chose to add the top two ideas: key moments with a player of the match, and a comparison with the other team at the same stage of a chase | Automatic tests on hand-made innings, a check against two real matches from the live site, and screens in light and dark with accessibility checks |
| 25 Dec 2026 | Claude (Opus 5.6) | Reviewed the app as a senior software engineer would, at Mohan's request. Found that a frozen server stopped the match for good, that losing a database connection at the wrong moment could crash the server, that every visitor cost a trip to the database, and that nothing would tell us if the match stopped. Fixed these, and added a status page, scheduled checks, a security scan, disk cleanup (switched on after Mohan agreed) and a page for unexpected errors | 200 automatic tests, a server frozen and another killed on purpose, and rushes of 300 and 2,000 visitors at once, measured before and after |
| 26 Dec 2026 | Claude (Opus 5.6) | Checked the live app against the brief again. Innings summaries now use AI even when nobody is watching, and commentary can no longer mention a required rate before there is a target | 201 automatic tests, and the live site |
| 26 Dec 2026 | Claude (Opus 5.6) | At Mohan's request, put the scorecard tables before the graphs and added commentary read aloud by two voices, a caller and an expert | Automatic tests, including a whole innings timed against a listener's clock, and a real browser with a pretend voice at three screen sizes |
| 26 Dec 2026 | Claude (Opus 5.6) | Added Mohan's idea of a last match window, opened from the scoreboard. Also fixed windows not giving keyboard focus back when closed | A real browser at three sizes, with accessibility checks, and four matches finishing while the window was open |

Mohan set the goals and priorities: a stack without limits, security throughout, low running cost, and honest use of psychology in the design.

## AI inside the app

| Use | What AI may do | Without AI |
| --- | --- | --- |
| Commentary | Write a line from the ball's data and one fact about the match that code worked out. Code then checks the line | Template line |
| Ask the match | Choose a lookup. It never writes the answer | Keyword matching |
| Chat moderation | Say allowed or not allowed | Word list plus stricter rules |
| Innings summary | Write a summary, which code then checks | Template summary |
