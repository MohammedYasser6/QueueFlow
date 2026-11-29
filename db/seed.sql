-- QueueFlow demo data: accounts, counters and the office row.
-- Layer: data. Loaded after schema.sql on first start of the db container.
-- Passwords (bcrypt, cost 10): students = student123, employees = employee123, manager = manager123.

INSERT INTO users (id, username, email, password_hash, role) VALUES
  (1, 'student1',  'student1@queueflow.test',  '$2b$10$/b0h2kcdGW0x58uMLyjwZ.FXU6hgMHyObhAv3unPYgn.0CGhaVisa', 'STUDENT'),
  (2, 'student2',  'student2@queueflow.test',  '$2b$10$/b0h2kcdGW0x58uMLyjwZ.FXU6hgMHyObhAv3unPYgn.0CGhaVisa', 'STUDENT'),
  (3, 'student3',  'student3@queueflow.test',  '$2b$10$/b0h2kcdGW0x58uMLyjwZ.FXU6hgMHyObhAv3unPYgn.0CGhaVisa', 'STUDENT'),
  (4, 'student4',  'student4@queueflow.test',  '$2b$10$/b0h2kcdGW0x58uMLyjwZ.FXU6hgMHyObhAv3unPYgn.0CGhaVisa', 'STUDENT'),
  (5, 'student5',  'student5@queueflow.test',  '$2b$10$/b0h2kcdGW0x58uMLyjwZ.FXU6hgMHyObhAv3unPYgn.0CGhaVisa', 'STUDENT'),
  (6, 'employee1', 'employee1@queueflow.test', '$2b$10$GVjdA4cxN2wyPMIKg6nEnefYcBkPKBpEwIDtzycTjrHC1cUrLnhN6', 'EMPLOYEE'),
  (7, 'employee2', 'employee2@queueflow.test', '$2b$10$GVjdA4cxN2wyPMIKg6nEnefYcBkPKBpEwIDtzycTjrHC1cUrLnhN6', 'EMPLOYEE'),
  (8, 'manager',   'manager@queueflow.test',   '$2b$10$2T0VXnpAQkZcRede3S1pte4FWQsBEdFTsZ2RMFHZlu5fjgCr/7582', 'MANAGER');

-- Keep the id sequence ahead of the fixed ids above.
SELECT setval('users_id_seq', (SELECT max(id) FROM users));

INSERT INTO counters (id, name, active, employee_id) VALUES
  (1, 'Counter 1', TRUE, 6),
  (2, 'Counter 2', TRUE, 7);

INSERT INTO office_settings (id, entry_open, next_ticket_number) VALUES (1, TRUE, 1);
