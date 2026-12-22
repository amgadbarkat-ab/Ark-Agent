-- "Train your agents" (v0.1.78): one row per subscription. The package itself is never kept here: it
-- goes on to the Control Board, and `received_at` says when.
CREATE TABLE IF NOT EXISTS training_orders (
  subscription_id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  agents INTEGER NOT NULL,
  -- The one package this payment is for, and the hash of the word that cancels it: both were signed into
  -- the payment page's address, so nobody chose them afterwards.
  package_sha256 TEXT NOT NULL,
  cancel_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  session_id TEXT NOT NULL,
  ordered_at INTEGER NOT NULL,
  paid_until INTEGER,
  received_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS training_orders_customer ON training_orders (customer_id, ordered_at);
-- Not unique: a request paid twice is two subscriptions, and the board must show both to refund one.
CREATE INDEX IF NOT EXISTS training_orders_request ON training_orders (customer_id, request_id);
