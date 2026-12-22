-- The daily limit on live chats before activation (v0.1.78): a keyed hash of the address, for a day.
-- In a file of its own, so a database made before it still gets the table.
CREATE TABLE IF NOT EXISTS chat_unverified (address_hash TEXT NOT NULL, install_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (address_hash, install_id));
