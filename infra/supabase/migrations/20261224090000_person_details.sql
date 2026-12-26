-- Optional details of a member or an enquiry, one object per record: date of birth, gender, home address, a relative,
-- the emergency contact and the fitness goal. The desk fills them on Enroll and pay, New enquiry and in Edit mode; they
-- follow an enquiry into the member it becomes, and a member into the branch they move to. Trainers never receive them,
-- and anonymizing a member empties them. No health data goes here (that is encrypted, docs/architecture/security.md §6).
-- The API checks each field; the table only insists on an object. No functions, no data change, no table rewrite
-- (constant default). forge_runtime already has table-level grants; the analytics roles never read this column.
ALTER TABLE forge.members
    ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT members_details_object CHECK (jsonb_typeof(details) = 'object');
ALTER TABLE forge.leads
    ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT leads_details_object CHECK (jsonb_typeof(details) = 'object');
