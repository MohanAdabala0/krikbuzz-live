CREATE TABLE predictions (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id   text NOT NULL REFERENCES matches (id),
  game_id    bigint NOT NULL REFERENCES games (id),
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  innings    smallint NOT NULL CHECK (innings IN (1, 2)),
  over_no    smallint NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  bucket     text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Filled in when the over ends. If the over is never bowled, void is set instead.
  over_runs  smallint,
  points     smallint CHECK (points IN (0, 3, 10)),
  void       boolean NOT NULL DEFAULT false,
  -- One prediction per fan per over, even if two requests arrive together.
  UNIQUE (game_id, innings, over_no, user_id)
);
CREATE INDEX predictions_leaderboard ON predictions (match_id, user_id) INCLUDE (points) WHERE points IS NOT NULL;
CREATE INDEX predictions_by_user ON predictions (user_id, id DESC);

CREATE TABLE chat_messages (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id     text NOT NULL REFERENCES matches (id),
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  text         text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 300),
  -- pending while moderation decides. Only allowed messages are ever shown.
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'allowed', 'blocked')),
  moderated_by text CHECK (moderated_by IN ('rules', 'ai')),
  created_at   timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX chat_recent ON chat_messages (match_id, id DESC) WHERE status = 'allowed';
CREATE INDEX chat_rate ON chat_messages (user_id, created_at DESC);

CREATE TABLE commentary (
  match_id text NOT NULL,
  seq      bigint NOT NULL,
  text     text NOT NULL,
  -- ai: written by the model. auto: written by our template.
  source   text NOT NULL CHECK (source IN ('ai', 'auto')),
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, seq) REFERENCES balls (match_id, seq) ON DELETE CASCADE
);

CREATE TABLE innings_summaries (
  game_id    bigint NOT NULL REFERENCES games (id),
  innings    smallint NOT NULL CHECK (innings IN (1, 2)),
  summary    text NOT NULL,
  highlights text[] NOT NULL CHECK (cardinality(highlights) = 3),
  source     text NOT NULL CHECK (source IN ('ai', 'auto')),
  PRIMARY KEY (game_id, innings)
);

-- How many AI requests were made each day, for the budget cap.
CREATE TABLE ai_usage (
  day        date NOT NULL,
  purpose    text NOT NULL,
  requests   integer NOT NULL DEFAULT 0,
  tokens_in  bigint NOT NULL DEFAULT 0,
  tokens_out bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, purpose)
);
