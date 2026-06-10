DROP TABLE IF EXISTS live_predictions;
DROP TABLE IF EXISTS telegram_subscribers;

CREATE TABLE live_predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    minute INTEGER,
    score_home INTEGER,
    score_away INTEGER,
    prob_home REAL,
    prob_draw REAL,
    prob_away REAL,
    event_trigger TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE telegram_subscribers (
    chat_id INTEGER PRIMARY KEY,
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
