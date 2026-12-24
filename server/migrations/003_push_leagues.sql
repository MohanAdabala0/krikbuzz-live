-- Phones that asked for wicket alerts. No login needed, so there is no link to a person.
CREATE TABLE push_subscriptions (
  endpoint   text PRIMARY KEY CHECK (char_length(endpoint) <= 1000),
  match_id   text NOT NULL REFERENCES matches (id),
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX push_active ON push_subscriptions (match_id, expires_at);

-- The key pair that proves a push came from us. Made once, on first start, and shared by every server.
CREATE TABLE push_keys (
  only_row    boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  public_key  text NOT NULL,
  private_key text NOT NULL
);

CREATE TABLE leagues (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Anyone with the code can join, so it is long and random.
  code       text NOT NULL UNIQUE,
  match_id   text NOT NULL REFERENCES matches (id),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE league_members (
  league_id uuid NOT NULL REFERENCES leagues (id) ON DELETE CASCADE,
  user_id   uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (league_id, user_id)
);
CREATE INDEX league_members_by_user ON league_members (user_id);
