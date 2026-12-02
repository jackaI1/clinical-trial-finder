-- The daily budget for typing (see handler.js). Create once with:
--   npx wrangler d1 execute <database> --remote --file schema.sql
CREATE TABLE IF NOT EXISTS ai_day (day TEXT PRIMARY KEY, neurons REAL NOT NULL);
CREATE TABLE IF NOT EXISTS ai_visitor (day TEXT NOT NULL, who TEXT NOT NULL, messages INTEGER NOT NULL, PRIMARY KEY (day, who));
