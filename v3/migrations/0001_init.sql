CREATE TABLE members (
  member_id TEXT PRIMARY KEY, name TEXT NOT NULL, english TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', birthday TEXT NOT NULL DEFAULT '', greet INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1, line_user_id TEXT UNIQUE, line_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE roles (term INTEGER NOT NULL, member_id TEXT NOT NULL REFERENCES members, position TEXT NOT NULL, PRIMARY KEY (term, member_id));
CREATE VIEW people AS SELECT m.*, COALESCE(r.position, '會員') position FROM members m
  LEFT JOIN roles r ON r.member_id = m.member_id AND r.term = CAST(strftime('%Y', 'now', '+8 hours', 'start of month', '-6 months') AS INTEGER);
CREATE TABLE events (
  event_id TEXT PRIMARY KEY, title TEXT NOT NULL, start_at TEXT NOT NULL, location TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  fee TEXT NOT NULL DEFAULT '', dress TEXT NOT NULL DEFAULT '', parking TEXT NOT NULL DEFAULT '', link_url TEXT NOT NULL DEFAULT '', reg_deadline TEXT NOT NULL,
  reg_status TEXT NOT NULL DEFAULT 'open', checkin_status TEXT NOT NULL DEFAULT 'open', status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL DEFAULT ''
);
CREATE INDEX events_start ON events (start_at);
CREATE TABLE registrations (
  event_id TEXT NOT NULL REFERENCES events, member_id TEXT NOT NULL REFERENCES members, going INTEGER NOT NULL, adults INTEGER NOT NULL DEFAULT 0, children INTEGER NOT NULL DEFAULT 0,
  vegetarian INTEGER NOT NULL DEFAULT 0, guests TEXT NOT NULL DEFAULT '', recorded_by TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (event_id, member_id)
);
CREATE INDEX registrations_member ON registrations (member_id);
CREATE INDEX registrations_updated ON registrations (updated_at);
CREATE TABLE attendance (
  event_id TEXT NOT NULL REFERENCES events, member_id TEXT NOT NULL REFERENCES members, checkin_at TEXT NOT NULL, source TEXT NOT NULL, recorded_by TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (event_id, member_id)
);
CREATE INDEX attendance_member ON attendance (member_id);
CREATE TABLE admins (
  admin_id TEXT PRIMARY KEY, line_user_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, owner INTEGER NOT NULL DEFAULT 0, perms TEXT NOT NULL DEFAULT '',
  expires_on TEXT NOT NULL DEFAULT '', notify TEXT NOT NULL DEFAULT 'daily', created_at TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX one_owner ON admins (owner) WHERE owner = 1;
CREATE TABLE invites (
  code TEXT PRIMARY KEY, kind TEXT NOT NULL, member_id TEXT, perms TEXT NOT NULL DEFAULT '', expires_on TEXT NOT NULL DEFAULT '', replaces TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', valid_until TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX invites_member ON invites (member_id);
CREATE TABLE applications (
  line_user_id TEXT PRIMARY KEY, application_id TEXT NOT NULL UNIQUE, line_name TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, resolved_by TEXT NOT NULL DEFAULT ''
);
CREATE TABLE line_groups (group_id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'disabled', updated_at TEXT NOT NULL DEFAULT '');
CREATE TABLE notices (key TEXT PRIMARY KEY, sent_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE TABLE draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT, scope TEXT NOT NULL, entry TEXT NOT NULL, position TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, prize TEXT NOT NULL,
  absent INTEGER NOT NULL DEFAULT 0, batch TEXT NOT NULL, at TEXT NOT NULL, UNIQUE (scope, entry)
);
