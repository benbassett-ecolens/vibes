-- Users can flag a contact for admin review (duplicate, left the company, junk…).
-- Admins work the queue in Settings → Contact review: keep, archive or delete.
ALTER TABLE contacts
  ADD COLUMN review_requested_at timestamptz,
  ADD COLUMN review_requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN review_note text;
CREATE INDEX IF NOT EXISTS contacts_review_idx ON contacts (review_requested_at) WHERE review_requested_at IS NOT NULL;
