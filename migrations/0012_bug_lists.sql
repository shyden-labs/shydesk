-- shyden-labs/shydesk#516: each product sets its own lists for a bug report's
-- "Where did it go wrong?" and "Device or computer" questions, with their words
-- in other languages. '{}' means the product has set none, so the form offers
-- the default lists.
ALTER TABLE ticket_types ADD COLUMN bug_lists_json TEXT NOT NULL DEFAULT '{}';
