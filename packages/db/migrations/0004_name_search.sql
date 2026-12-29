-- The first version paired some Arabic letters wrongly and kept Al-Noor apart from Al Noor.
-- Every mark is removed, common spelling variants become one letter, and spaces are ignored.
drop index pub.pub_site_search;
--> statement-breakpoint
create or replace function app.search_text(value text) returns text language sql immutable parallel safe
  return translate(
    regexp_replace(
      regexp_replace(lower(normalize(value, NFKD)), '[\u0300-\u036f\u064b-\u065f\u0670\u0640\u02bb-\u02bf]', '', 'g'),
      '[[:space:][:punct:]’‘]', '', 'g'),
    'ٱىةیک', 'ايهيك');
