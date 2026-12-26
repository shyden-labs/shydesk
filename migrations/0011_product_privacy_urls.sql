-- shyden-labs/shydesk#78: each product links its English and Indonesian privacy
-- policies from the contact form, which is refused for a product with none. The
-- products already there get theirs here, so no form stops at the deploy; an
-- admin can change them on the product's page.
ALTER TABLE products ADD COLUMN privacy_url_en TEXT;
ALTER TABLE products ADD COLUMN privacy_url_id TEXT;

UPDATE products SET privacy_url_en = 'https://shyden.co.uk/privacy/', privacy_url_id = 'https://shyden.co.uk/id/privacy/' WHERE id = 'shyden-co-uk';
UPDATE products SET privacy_url_en = 'https://shytalk.app/privacy', privacy_url_id = 'https://shytalk.app/id/privacy' WHERE id = 'shytalk';
UPDATE products SET privacy_url_en = 'https://yaweloidle.com/privacy', privacy_url_id = 'https://yaweloidle.com/id/privacy' WHERE id = 'yawelo-idle';
