-- Word forms in search: accents are ignored (unaccent), every query word is a prefix, and a trigram match
-- (word_similarity) finds other forms of a word, e.g. "документи" finds "документ".
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Like "simple" (no stemming, works for any language), but with accents removed from every token.
CREATE TEXT SEARCH CONFIGURATION simple_unaccent (COPY = simple);
ALTER TEXT SEARCH CONFIGURATION simple_unaccent ALTER MAPPING FOR hword, hword_part, word WITH unaccent, simple;

ALTER TABLE "document_search_index" ADD COLUMN "search_text" TEXT;

-- Re-index what is already there with the new configuration (same limits as SearchIndexProcessor).
UPDATE "document_search_index" si
SET search_vector = setweight(to_tsvector('simple_unaccent', d.title), 'A')
                 || setweight(to_tsvector('simple_unaccent', left(d.content_text, 500000)), 'B'),
    search_text = unaccent(lower(d.title || ' ' || left(d.content_text, 50000)))
FROM "documents" d
WHERE d.id = si.document_id;

CREATE INDEX "document_search_index_search_text_idx" ON "document_search_index" USING GIN ("search_text" gin_trgm_ops);
