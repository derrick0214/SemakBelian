-- A check can add a second and third delivery order (do2, do3), a return note and a supplier credit note
-- next to its purchase order, delivery order and invoice. Each still appears once per check.
alter table documents drop constraint documents_role_check;
alter table documents add constraint documents_role_check check (role in ('po', 'do', 'invoice', 'do2', 'do3', 'return', 'credit'));
