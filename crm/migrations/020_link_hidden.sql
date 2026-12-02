-- Contacts an admin chose to leave out of the "link contacts to companies" review list.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS link_hidden_at timestamptz;
