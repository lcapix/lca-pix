-- migrate-236: the JSON workspace goes (plan 08, end of stage P1; Shreya 2026-11-18: "json is never the way to store
-- things"). Since migrate-235 every part of /w lives in V2's typed tables and nothing reads these two. No company's
-- data is in them that is not elsewhere: V2 has no outside users, and the local demo companies are rebuilt from files.
DROP TABLE workspace_files;
DROP TABLE workspaces;
