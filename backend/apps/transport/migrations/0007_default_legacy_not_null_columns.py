"""
Databases that already had Transport tables from an older schema still carry
legacy columns added by core migrations that are no longer in this codebase
(core 0017-0022 from an earlier branch): vehicles.capacity and
transport_routes.color / description / direction / end_location / route_code /
start_location. They are NOT NULL without a default and the current models
never write them, so every INSERT into these tables failed ("A required field
is missing ... (schema mismatch)", a 400 on the screens).

This gives each such column a database default equal to the value existing
rows already hold, so inserts succeed. It only touches a column that exists,
is NOT NULL and has no default; nothing is dropped and no existing value
changes. On fresh databases (no legacy columns) and on SQLite it does nothing.

Merge note: demo-mulugu briefly had two versions of this migration (same name,
same columns). They were combined here; a database that already applied either
one records this name as applied and is not changed again.
"""
from django.db import migrations

# table -> {legacy column: default (matches the values already stored)}
LEGACY_DEFAULTS = {
    "vehicles": {"capacity": 0},
    "transport_routes": {
        "color": "",
        "description": "",
        "direction": "home_to_school",
        "end_location": "",
        "route_code": "",
        "start_location": "",
    },
}


def _columns_without_default(cursor, table):
    cursor.execute(
        """
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = %s
          AND is_nullable = 'NO' AND column_default IS NULL
        """,
        [table],
    )
    return {row[0] for row in cursor.fetchall()}


def set_defaults(apps, schema_editor):
    if schema_editor.connection.vendor != "postgresql":
        return
    quote = schema_editor.quote_name
    with schema_editor.connection.cursor() as cursor:
        for table, columns in LEGACY_DEFAULTS.items():
            present = _columns_without_default(cursor, table)
            for column, default in columns.items():
                if column in present:
                    cursor.execute(f"ALTER TABLE {quote(table)} ALTER COLUMN {quote(column)} SET DEFAULT %s", [default])


def drop_defaults(apps, schema_editor):
    # Reverting restores the old state: the defaults on these legacy columns are removed,
    # so inserts into these tables fail again while the columns exist.
    if schema_editor.connection.vendor != "postgresql":
        return
    quote = schema_editor.quote_name
    with schema_editor.connection.cursor() as cursor:
        for table, columns in LEGACY_DEFAULTS.items():
            cursor.execute(
                "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = %s",
                [table],
            )
            present = {row[0] for row in cursor.fetchall()}
            for column in columns:
                if column in present:
                    cursor.execute(f"ALTER TABLE {quote(table)} ALTER COLUMN {quote(column)} DROP DEFAULT")


class Migration(migrations.Migration):
    dependencies = [("transport", "0006_phase4_settings")]

    operations = [migrations.RunPython(set_defaults, drop_defaults)]
