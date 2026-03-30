const path = require("path");

const _typeMap = {
  INTEGER: "numeric",
  BIGINT: "numeric",
  HUGEINT: "numeric",
  FLOAT: "numeric",
  DOUBLE: "numeric",
  DECIMAL: "numeric",
  VARCHAR: "text",
  TEXT: "text",
  STRING: "text",
  BLOB: "binary",
  BOOLEAN: "boolean",
  BOOL: "boolean",
  DATE: "temporal",
  TIME: "temporal",
  TIMESTAMP: "temporal",
  "TIMESTAMP WITH TIME ZONE": "temporal",
  INTERVAL: "temporal",
  LIST: "complex",
  MAP: "complex",
  STRUCT: "complex",
  UNION: "complex",
};

const _resolveTypeCategory = (rawType) => {
  const upper = (rawType || "").toUpperCase();
  for (const [key, cat] of Object.entries(_typeMap)) {
    if (upper.startsWith(key)) return cat;
  }
  return "unknown";
};

const _buildColumnSummary = (schemaRows) => {
  return schemaRows.map((row) => ({
    name: row.column_name,
    rawType: row.column_type,
    category: _resolveTypeCategory(row.column_type),
    nullable: row.null_percentage !== "0%",
  }));
};

const _detectSchemaAnomaly = (columns) => {
  const names = columns.map((c) => c.name);
  const dupeCheck = new Set(names);
  if (dupeCheck.size !== names.length) {
    return { anomaly: true, reason: "Duplicate column names detected" };
  }
  if (columns.length === 0) {
    return { anomaly: true, reason: "Schema has zero columns" };
  }
  return { anomaly: false, reason: null };
};

const createSchemaManager = (logger) => {
  let _resolvedSchema = null;
  let _columnSummary = null;

  const resolveFromFile = async (dbAdapter, filePath) => {
    logger.section("SCHEMA RESOLUTION");
    logger.info(`Resolving schema from: ${path.basename(filePath)}`);

    const rows = await dbAdapter.getSchemaFromParquet(filePath);
    if (!rows || rows.length === 0)
      throw new Error("Schema resolution returned empty result");

    const summary = _buildColumnSummary(rows);
    const { anomaly, reason } = _detectSchemaAnomaly(summary);
    if (anomaly) throw new Error(`Schema anomaly: ${reason}`);

    _resolvedSchema = rows;
    _columnSummary = summary;

    logger.info(`Schema resolved: ${summary.length} column(s)`);

    const byCategory = summary.reduce((acc, col) => {
      acc[col.category] = (acc[col.category] || 0) + 1;
      return acc;
    }, {});

    Object.entries(byCategory).forEach(([cat, count]) => {
      logger.info(`  ${cat.padEnd(12)} : ${count} column(s)`);
    });

    logger.debug("Column manifest:");
    summary.forEach((col) => {
      logger.debug(`  ${col.name.padEnd(40)} ${col.rawType}`);
    });

    return summary;
  };

  const getResolved = () => {
    if (!_resolvedSchema) throw new Error("Schema not yet resolved");
    return _columnSummary;
  };

  const validateCompatibility = async (dbAdapter, tableName) => {
    if (!_resolvedSchema)
      throw new Error("Cannot validate — schema not resolved");
    const liveSchema = await dbAdapter.getSchema(tableName);
    const liveNames = new Set(liveSchema.map((r) => r.column_name));
    const resolvedNames = new Set(_columnSummary.map((c) => c.name));

    const missing = [...resolvedNames].filter((n) => !liveNames.has(n));
    const extra = [...liveNames].filter((n) => !resolvedNames.has(n));

    if (missing.length > 0)
      logger.warn(`Schema drift — missing columns: ${missing.join(", ")}`);
    if (extra.length > 0)
      logger.warn(`Schema drift — extra columns: ${extra.join(", ")}`);

    return { compatible: missing.length === 0, missing, extra };
  };

  return Object.freeze({ resolveFromFile, getResolved, validateCompatibility });
};

module.exports = { createSchemaManager };
