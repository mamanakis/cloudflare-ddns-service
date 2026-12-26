CREATE TABLE onboarding (
  username TEXT PRIMARY KEY NOT NULL,
  invite_id TEXT,
  pin TEXT,
  expires_at INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  salt TEXT,
  secret_hash TEXT,
  mode TEXT CHECK (mode IN ('token', 'password')),
  retry_hash TEXT,
  retry_until INTEGER,
  CHECK (pin IS NULL OR (invite_id IS NOT NULL AND expires_at IS NOT NULL AND secret_hash IS NULL)),
  CHECK (secret_hash IS NULL OR (salt IS NOT NULL AND mode IS NOT NULL AND retry_hash IS NOT NULL AND retry_until IS NOT NULL))
);
