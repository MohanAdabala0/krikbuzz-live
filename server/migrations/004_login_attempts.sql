-- Recent wrong passwords, kept here so that every server counts together.
CREATE TABLE login_attempts (
  -- A hash of the email and address, so this table does not say who tried from where.
  key   bytea PRIMARY KEY,
  tries integer NOT NULL,
  until timestamptz NOT NULL
);
CREATE INDEX login_attempts_until ON login_attempts (until);
