-- The language the ticket's form was shown in (shyden-labs/shydesk#363): id, th, vi or zh, so the
-- customer's emails speak it; null for English, and for every ticket from before this column.
ALTER TABLE tickets ADD COLUMN language TEXT;
