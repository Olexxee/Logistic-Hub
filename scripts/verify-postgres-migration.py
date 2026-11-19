#!/usr/bin/env python3
"""Compare PostgreSQL schema objects and, optionally, exact table row counts.

Usage:
  python scripts/verify-postgres-migration.py
  python scripts/verify-postgres-migration.py --compare-row-counts

SOURCE_DATABASE_URL and TARGET_DATABASE_URL must be set in the environment.
"""
from __future__ import annotations

import argparse
import os
import sys

import psycopg
from psycopg import sql


def fetch_rows(conn: psycopg.Connection, query: str) -> tuple[tuple, ...]:
    with conn.cursor() as cur:
        cur.execute(query)
        return tuple(tuple(row) for row in cur.fetchall())


def inventory(conn: psycopg.Connection) -> dict[str, tuple[tuple, ...]]:
    # Compare portable database objects. Ownership and grants are intentionally
    # excluded because the restore uses --no-owner/--no-acl on Neon.
    queries = {
        "tables_and_columns": """
            SELECT table_schema, table_name, ordinal_position, column_name,
                   data_type, udt_schema, udt_name, is_nullable,
                   column_default, character_maximum_length,
                   numeric_precision, numeric_scale
              FROM information_schema.columns
             WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
               AND table_schema NOT LIKE 'pg_toast%'
             ORDER BY table_schema, table_name, ordinal_position
        """,
        "enums": """
            SELECT n.nspname, t.typname, e.enumlabel, e.enumsortorder
              FROM pg_type t
              JOIN pg_enum e ON e.enumtypid = t.oid
              JOIN pg_namespace n ON n.oid = t.typnamespace
             WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY n.nspname, t.typname, e.enumsortorder
        """,
        "constraints": """
            SELECT n.nspname, c.relname, con.conname, con.contype,
                   pg_get_constraintdef(con.oid, true)
              FROM pg_constraint con
              JOIN pg_class c ON c.oid = con.conrelid
              JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY n.nspname, c.relname, con.conname
        """,
        "indexes": """
            SELECT schemaname, tablename, indexname, indexdef
              FROM pg_indexes
             WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY schemaname, tablename, indexname
        """,
        "views": """
            SELECT schemaname, viewname, definition
              FROM pg_views
             WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY schemaname, viewname
        """,
        "triggers": """
            SELECT n.nspname, c.relname, t.tgname,
                   pg_get_triggerdef(t.oid, true)
              FROM pg_trigger t
              JOIN pg_class c ON c.oid = t.tgrelid
              JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE NOT t.tgisinternal
               AND n.nspname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY n.nspname, c.relname, t.tgname
        """,
        "functions": """
            SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid),
                   pg_get_functiondef(p.oid)
              FROM pg_proc p
              JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
               AND p.prokind IN ('f', 'p')
             ORDER BY n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)
        """,
        "extensions": """
            SELECT extname, extversion
              FROM pg_extension
             ORDER BY extname
        """,
        "sequence_definitions": """
            SELECT schemaname, sequencename, data_type, start_value,
                   min_value, max_value, increment_by, cycle, cache_size
              FROM pg_sequences
             WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY schemaname, sequencename
        """,
        "row_security_policies": """
            SELECT schemaname, tablename, policyname, permissive, roles,
                   cmd, qual, with_check
              FROM pg_policies
             WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
             ORDER BY schemaname, tablename, policyname
        """,
    }
    return {name: fetch_rows(conn, query) for name, query in queries.items()}


def table_row_counts(conn: psycopg.Connection) -> dict[str, int]:
    with conn.cursor() as cur:
        cur.execute("""
            SELECT n.nspname, c.relname
              FROM pg_class c
              JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE c.relkind IN ('r', 'p')
               AND n.nspname NOT IN ('pg_catalog', 'information_schema')
               AND n.nspname NOT LIKE 'pg_toast%'
             ORDER BY n.nspname, c.relname
        """)
        tables = cur.fetchall()

    counts: dict[str, int] = {}
    with conn.cursor() as cur:
        for schema_name, table_name in tables:
            cur.execute(
                sql.SQL("SELECT count(*) FROM {}.{}").format(
                    sql.Identifier(schema_name), sql.Identifier(table_name)
                )
            )
            counts[f"{schema_name}.{table_name}"] = int(cur.fetchone()[0])
    return counts


def sequence_values(conn: psycopg.Connection) -> tuple[tuple, ...]:
    return fetch_rows(conn, """
        SELECT schemaname, sequencename, last_value
          FROM pg_sequences
         WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
         ORDER BY schemaname, sequencename
    """)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--compare-row-counts",
        action="store_true",
        help="Compare exact row counts. Only use after production writes are frozen.",
    )
    args = parser.parse_args()

    source_url = os.environ.get("SOURCE_DATABASE_URL")
    target_url = os.environ.get("TARGET_DATABASE_URL")
    if not source_url or not target_url:
        print("SOURCE_DATABASE_URL and TARGET_DATABASE_URL are required.", file=sys.stderr)
        return 2

    with psycopg.connect(source_url, connect_timeout=15, autocommit=True) as source, \
         psycopg.connect(target_url, connect_timeout=15, autocommit=True) as target:
        source_inventory = inventory(source)
        target_inventory = inventory(target)

        failed = False
        for name in source_inventory:
            if source_inventory[name] != target_inventory[name]:
                failed = True
                source_set = set(source_inventory[name])
                target_set = set(target_inventory[name])
                missing = source_set - target_set
                extra = target_set - source_set
                print(f"FAIL {name}: source={len(source_set)} target={len(target_set)}")
                if missing:
                    print(f"  missing in target (up to 10): {list(missing)[:10]}")
                if extra:
                    print(f"  unexpected in target (up to 10): {list(extra)[:10]}")
            else:
                print(f"PASS {name}: {len(source_inventory[name])} entries")

        if args.compare_row_counts:
            source_sequences = sequence_values(source)
            target_sequences = sequence_values(target)
            if source_sequences != target_sequences:
                failed = True
                print("FAIL sequence values differ between source and target")
            else:
                print(f"PASS sequence values: {len(source_sequences)} sequences")

            source_counts = table_row_counts(source)
            target_counts = table_row_counts(target)
            if source_counts != target_counts:
                failed = True
                for table in sorted(set(source_counts) | set(target_counts)):
                    left = source_counts.get(table)
                    right = target_counts.get(table)
                    if left != right:
                        print(f"FAIL row_count {table}: source={left} target={right}")
            else:
                print(f"PASS exact row counts: {len(source_counts)} tables")

        if failed:
            print("Migration verification FAILED.", file=sys.stderr)
            return 1

    print("Migration verification PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
