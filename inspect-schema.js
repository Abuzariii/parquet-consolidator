const path = require("path");
const duckdb = require("duckdb");
const fs = require("fs");

const DATA_DIR = path.join(__dirname, "data");

const _normalizePath = (p) => p.replace(/\\/g, "/");

const _findFirstParquet = (dir) => {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    if (e.isFile() && e.name.endsWith(".parquet")) {
      return path.join(dir, e.name);
    }
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      const found = _findFirstParquet(path.join(dir, e.name));
      if (found) return found;
    }
  }
  return null;
};

const _promisifyDb = (db) => ({
  all: (sql) =>
    new Promise((res, rej) =>
      db.all(sql, (err, rows) => (err ? rej(err) : res(rows)))
    ),
  close: () => new Promise((res) => db.close(() => res())),
});

const _formatBytes = (n) => {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(2)} KB`;
  return `${(n / 1048576).toFixed(2)} MB`;
};

const _pad = (str, len) => String(str).padEnd(len, " ");

(async () => {
  const firstFile = _findFirstParquet(DATA_DIR);
  if (!firstFile) {
    console.error(`No .parquet files found in: ${DATA_DIR}`);
    process.exit(1);
  }

  const stat = fs.statSync(firstFile);
  console.log(
    "\n════════════════════════════════════════════════════════════════════════"
  );
  console.log("  PARQUET SCHEMA INSPECTOR");
  console.log(
    "════════════════════════════════════════════════════════════════════════\n"
  );
  console.log(`File    : ${path.relative(DATA_DIR, firstFile)}`);
  console.log(`Size    : ${_formatBytes(stat.size)}`);
  console.log(`Mtime   : ${new Date(stat.mtimeMs).toISOString()}\n`);

  const db = new duckdb.Database(":memory:");
  const api = _promisifyDb(db);

  const norm = _normalizePath(firstFile);

  const schemaRows = await api.all(
    `DESCRIBE SELECT * FROM read_parquet('${norm}') LIMIT 0`
  );
  const countRows = await api.all(
    `SELECT count(*) AS cnt FROM read_parquet('${norm}')`
  );
  const rowCount = Number(countRows[0]?.cnt ?? 0);

  console.log(`Rows    : ${rowCount.toLocaleString()}`);
  console.log(`Columns : ${schemaRows.length}\n`);

  console.log(_pad("COLUMN NAME", 45) + _pad("TYPE", 28) + "NULLABLE");
  console.log("─".repeat(90));
  schemaRows.forEach((r, i) => {
    const idx = String(i + 1).padStart(3, " ");
    console.log(
      `${idx}. ${_pad(r.column_name, 42)} ${_pad(r.column_type, 28)} ${
        r.null_percentage ?? ""
      }`
    );
  });

  const sampleRows = await api.all(
    `SELECT * FROM read_parquet('${norm}') LIMIT 5`
  );
  if (sampleRows.length > 0) {
    console.log(
      "\n── SAMPLE ROWS (first 5) ──────────────────────────────────────────────"
    );
    sampleRows.forEach((row, i) => {
      console.log(`\n  Row ${i + 1}:`);
      Object.entries(row).forEach(([k, v]) => {
        const display = v === null ? "NULL" : String(v).slice(0, 120);
        console.log(`    ${_pad(k, 40)} = ${display}`);
      });
    });
  }

  await api.close();

  console.log(
    "\n════════════════════════════════════════════════════════════════════════\n"
  );
})();
