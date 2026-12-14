#!/bin/sh
# Runs once, when the database volume is new: loads the copy (DEMO base plant CC0015, built through Pools, and the
# empty Practice plant). A later start keeps whatever was changed; "docker compose down -v" starts over from the copy.
set -e
pg_restore --no-owner --exit-on-error --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" /demo/lcapix-demo.dump
echo "lcapix demo: the copy is loaded"
