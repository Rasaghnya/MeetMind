import { db, DB_PATH, getSchemaSummary } from '../db.ts';

const summary = getSchemaSummary(db);

console.log(`Database: ${DB_PATH}`);
console.log(`Integrity: ${summary.integrity}`);
console.log(`Foreign key violations: ${summary.foreign_key_violations}`);
console.log(
  `Migrations: ${summary.migrations.map((m) => `v${m.version} (${m.name})`).join(', ') || 'none'}`
);
console.log(`\nTables (${summary.tables.length}):`);
for (const table of summary.tables) {
  const fkSummary = table.foreign_keys.length
    ? ` | FK -> ${table.foreign_keys.map((f) => `${f.table}.${f.to}`).join(', ')}`
    : '';
  console.log(
    `  - ${table.name}: ${table.columns.length} cols, ${table.indexes.length} indexes, ${table.row_count} rows${fkSummary}`
  );
}

db.close();
