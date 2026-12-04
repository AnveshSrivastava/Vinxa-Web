import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

interface TableInfoColumn {
  name: string;
}

export function openDatabase(databasePath: string): DatabaseSync {
  if (databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const db = new DatabaseSync(databasePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS meetings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'auto',
      bookmarks_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL,
      processing_stage TEXT,
      processing_error TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      audio_path TEXT,
      audio_mime_type TEXT,
      audio_deleted_at INTEGER,
      share_token TEXT UNIQUE,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_meetings_share_token
      ON meetings(share_token);

    CREATE TABLE IF NOT EXISTS speakers (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      label TEXT NOT NULL,
      display_name TEXT,
      uncertain INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_speakers_meeting_id
      ON speakers(meeting_id);

    CREATE TABLE IF NOT EXISTS transcript_segments (
      pk TEXT PRIMARY KEY,
      id TEXT NOT NULL,
      meeting_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      seq_index INTEGER NOT NULL,
      start_ms INTEGER NOT NULL,
      end_ms INTEGER NOT NULL,
      text TEXT NOT NULL,
      speaker_id TEXT,
      speaker_label TEXT,
      speaker_uncertain INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
      FOREIGN KEY (speaker_id) REFERENCES speakers(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_segments_meeting_stage
      ON transcript_segments(meeting_id, stage, seq_index);

    CREATE TABLE IF NOT EXISTS insights (
      meeting_id TEXT PRIMARY KEY,
      summary TEXT NOT NULL,
      key_points_json TEXT NOT NULL,
      decisions_json TEXT NOT NULL,
      action_items_json TEXT NOT NULL,
      unresolved_issues_json TEXT NOT NULL,
      model_used TEXT NOT NULL,
      generated_at INTEGER NOT NULL,
      FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
    );
  `);

  // Safe additive migrations for pre-existing Phase 6–8 SQLite files
  const existingCols = new Set(
    (db.prepare('PRAGMA table_info(meetings);').all() as unknown as TableInfoColumn[]).map(
      (c) => c.name
    )
  );
  if (!existingCols.has('language')) {
    db.exec("ALTER TABLE meetings ADD COLUMN language TEXT NOT NULL DEFAULT 'auto';");
  }
  if (!existingCols.has('bookmarks_json')) {
    db.exec("ALTER TABLE meetings ADD COLUMN bookmarks_json TEXT NOT NULL DEFAULT '[]';");
  }

  const speakerCols = new Set(
    (db.prepare('PRAGMA table_info(speakers);').all() as unknown as TableInfoColumn[]).map(
      (c) => c.name
    )
  );
  if (!speakerCols.has('display_name')) {
    db.exec('ALTER TABLE speakers ADD COLUMN display_name TEXT;');
  }

  return db;
}
