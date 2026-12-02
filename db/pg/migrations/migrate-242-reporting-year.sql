-- PER-1 (S3, decided by Shreya 2026-12-02): one reporting period, a calendar year, chosen in one place and used by every
-- screen. Before: Site took the latest year of utility bills and Carbon the year of the newest posting, so one company
-- showed 2024 on Site (539.0 t) and 2025 on Carbon (48.1 t). NULL until the person picks a year: the app then shows the
-- year its bills cover (the latest, unless plainly partial). A change is in the books' history (org_settings__event).
ALTER TABLE org_settings ADD COLUMN reporting_year smallint CHECK (reporting_year BETWEEN 1990 AND 2100);
