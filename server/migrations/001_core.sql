CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  name          text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- A match is the channel fans follow, such as "demo". It never ends.
CREATE TABLE matches (
  id       text PRIMARY KEY,
  title    text NOT NULL,
  last_seq bigint NOT NULL DEFAULT 0
);

-- A game is one full contest played on that channel. The demo match loops
-- through game 1, game 2, and so on, while seq keeps rising.
CREATE TABLE games (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id       text NOT NULL REFERENCES matches (id),
  number         integer NOT NULL,
  first_batting  text NOT NULL,
  second_batting text NOT NULL CHECK (second_batting <> first_batting),
  first_seq      bigint NOT NULL,
  -- The latest over that has started. Predictions for it are closed.
  locked_innings smallint NOT NULL DEFAULT 0,
  locked_over    smallint NOT NULL DEFAULT 0,
  result         text,
  started_at     timestamptz NOT NULL DEFAULT now(),
  ended_at       timestamptz,
  UNIQUE (match_id, number)
);
-- At most one unfinished game per match.
CREATE UNIQUE INDEX one_live_game ON games (match_id) WHERE ended_at IS NULL;

CREATE TABLE balls (
  match_id     text NOT NULL REFERENCES matches (id),
  seq          bigint NOT NULL CHECK (seq > 0),
  game_id      bigint NOT NULL REFERENCES games (id),
  innings      smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no      smallint NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  ball_no      smallint NOT NULL CHECK (ball_no BETWEEN 1 AND 6),
  bowler       text NOT NULL,
  striker      text NOT NULL,
  non_striker  text NOT NULL,
  bat          smallint NOT NULL CHECK (bat >= 0),
  wides        smallint NOT NULL CHECK (wides >= 0),
  no_balls     smallint NOT NULL CHECK (no_balls IN (0, 1)),
  byes         smallint NOT NULL CHECK (byes >= 0),
  leg_byes     smallint NOT NULL CHECK (leg_byes >= 0),
  wicket_kind  text CHECK (wicket_kind IN ('bowled', 'caught', 'lbw', 'stumped', 'run out')),
  wicket_out   text CHECK (wicket_out IN ('striker', 'nonStriker')),
  fielder      text,
  -- The score after this ball, so the feed can show it without adding up.
  runs_after    smallint NOT NULL,
  wickets_after smallint NOT NULL CHECK (wickets_after BETWEEN 0 AND 10),
  legal_after   smallint NOT NULL CHECK (legal_after BETWEEN 0 AND 120),
  target        smallint,
  bowled_at    timestamptz NOT NULL,
  -- The database itself refuses two balls with the same number.
  PRIMARY KEY (match_id, seq),
  CHECK ((wicket_kind IS NULL) = (wicket_out IS NULL))
);
CREATE INDEX balls_by_game ON balls (game_id, seq);

INSERT INTO matches (id, title) VALUES ('demo', 'Krikbuzz Premier T20 (demo)');
