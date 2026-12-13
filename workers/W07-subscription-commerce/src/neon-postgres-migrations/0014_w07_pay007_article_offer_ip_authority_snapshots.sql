-- PAY-007: immutable D20 authority evidence for each ArticleOffer version.
-- Legacy rows remain nullable and are rejected for new purchase resolution until re-versioned.
BEGIN;

ALTER TABLE article_offer_versions
  ADD COLUMN ip_id TEXT
    CHECK (ip_id IS NULL OR length(ip_id) BETWEEN 1 AND 256);

ALTER TABLE article_offer_versions
  ADD COLUMN ip_authority_snapshots_json TEXT
    CHECK (ip_authority_snapshots_json IS NULL OR
      (length(ip_authority_snapshots_json) BETWEEN 2 AND 32768
       AND jsonb_typeof(ip_authority_snapshots_json::jsonb) = 'array'
       AND jsonb_array_length(ip_authority_snapshots_json::jsonb) > 0));

ALTER TABLE article_offer_versions
  ADD CONSTRAINT article_offer_versions_ip_authority_pair_check CHECK (
    (ip_id IS NULL AND ip_authority_snapshots_json IS NULL)
    OR (ip_id IS NOT NULL AND ip_authority_snapshots_json IS NOT NULL)
  );

COMMIT;
