-- Migration: d1-02-w03-content-translations-v1
-- Owner: W03. Additive translation metadata only; artifact payloads remain in private R2.
-- This migration does not alter original content rows or import business data.
BEGIN;

CREATE TABLE content_translations (
  translation_id TEXT PRIMARY KEY NOT NULL,
  content_id TEXT NOT NULL,
  content_revision INTEGER NOT NULL CHECK (content_revision >= 1),
  content_version INTEGER NOT NULL CHECK (content_version >= 1),
  source_language TEXT NOT NULL,
  target_language TEXT NOT NULL,
  source_content_hash CHAR(64) NOT NULL
    CHECK (source_content_hash ~ '^[0-9a-f]{64}$'),
  provider_id TEXT NOT NULL,
  provider_model TEXT NOT NULL,
  artifact_object_key TEXT NOT NULL
    CHECK (artifact_object_key LIKE 'content-translations/%'),
  artifact_content_type TEXT NOT NULL
    CHECK (artifact_content_type = 'application/json; charset=utf-8'),
  artifact_size_bytes BIGINT NOT NULL CHECK (artifact_size_bytes > 0),
  artifact_sha256 CHAR(64) NOT NULL
    CHECK (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  status TEXT NOT NULL DEFAULT 'READY' CHECK (status = 'READY'),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK (source_language <> target_language),
  UNIQUE (
    content_id, content_revision, source_content_hash, source_language,
    target_language, provider_id, provider_model
  ),
  UNIQUE (artifact_object_key)
);

CREATE INDEX content_translations_current_lookup_idx
  ON content_translations (content_id, content_revision, target_language, status);
CREATE INDEX content_translations_created_at_idx
  ON content_translations (created_at);

COMMIT;
