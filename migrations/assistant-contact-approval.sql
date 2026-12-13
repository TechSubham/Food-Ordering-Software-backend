ALTER TABLE contact_us ADD COLUMN IF NOT EXISTS assistant_approval_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS contact_us_assistant_approval_id
    ON contact_us (assistant_approval_id);
