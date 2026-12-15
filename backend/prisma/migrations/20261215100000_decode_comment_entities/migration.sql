-- Comment bodies used to be stored HTML-encoded by sanitize-html ("Tom &amp; Jerry"), while the UI renders them
-- as plain text. Decode the entities sanitize-html emits, exactly once. `&amp;` goes last so that an encoded
-- literal like "&amp;lt;" becomes "&lt;" (what the author typed), not "<".
UPDATE "comments"
SET "body" = replace(replace(replace(replace(replace("body", '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&')
WHERE "body" LIKE '%&%;%';

-- Mention/reply notifications copied an excerpt of the encoded body into their payload.
UPDATE "notifications"
SET "payload" = jsonb_set(
  "payload",
  '{excerpt}',
  to_jsonb(replace(replace(replace(replace(replace("payload"->>'excerpt', '&lt;', '<'), '&gt;', '>'), '&quot;', '"'), '&#39;', ''''), '&amp;', '&'))
)
WHERE "payload" ? 'excerpt' AND "payload"->>'excerpt' LIKE '%&%;%';
