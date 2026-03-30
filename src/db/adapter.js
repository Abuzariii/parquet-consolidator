const duckdb = require("duckdb");
const path = require("path");

const _promisifyDb = (db) => {
  const run = (sql, ...params) =>
    new Promise((resolve, reject) => {
      const cb = (err, res) => (err ? reject(err) : resolve(res));
      params.length > 0 ? db.run(sql, ...params, cb) : db.run(sql, cb);
    });

  const all = (sql, ...params) =>
    new Promise((resolve, reject) => {
      const cb = (err, rows) => (err ? reject(err) : resolve(rows || []));
      params.length > 0 ? db.all(sql, ...params, cb) : db.all(sql, cb);
    });

  const exec = (sql) =>
    new Promise((resolve, reject) => {
      db.exec(sql, (err) => (err ? reject(err) : resolve()));
    });

  return { run, all, exec };
};

const _normalizePath = (p) => p.replace(/\\/g, "/");

const _buildCreateFromParquet = (tableName, filePath) => {
  const norm = _normalizePath(filePath);
  return `CREATE TABLE ${tableName} AS SELECT * FROM read_parquet('${norm}')`;
};

const _buildInsertFromParquet = (tableName, filePath) => {
  const norm = _normalizePath(filePath);
  return `INSERT INTO ${tableName} SELECT * FROM read_parquet('${norm}')`;
};

const _buildSchemaQuery = (tableName) =>
  `SELECT column_name, column_type, null_percentage FROM (DESCRIBE ${tableName}) ORDER BY column_name`;

const createDbAdapter = (logger) => {
  let _db = null;
  let _api = null;
  let _outputPath = null;

  const open = (outputPath) =>
    new Promise((resolve, reject) => {
      _outputPath = outputPath;
      logger.info(`Opening DuckDB: ${path.basename(outputPath)}`);
      _db = new duckdb.Database(outputPath, (err) => {
        if (err)
          return reject(new Error(`Failed to open DuckDB: ${err.message}`));
        _api = _promisifyDb(_db);
        logger.info("DuckDB connection established");
        resolve();
      });
    });

  const applyPragmas = async () => {
    await _api.exec(`PRAGMA threads=4`);
    await _api.exec(`PRAGMA memory_limit='2GB'`);
    await _api.exec(`PRAGMA temp_directory='.'`);
    logger.debug("DuckDB pragmas applied");
  };

  const tableExists = async (tableName) => {
    const rows = await _api.all(
      `SELECT count(*) AS cnt FROM information_schema.tables WHERE table_name = ?`,
      tableName
    );
    return rows[0]?.cnt > 0;
  };

  const createTableFromParquet = async (tableName, filePath) => {
    const sql = _buildCreateFromParquet(tableName, filePath);
    logger.debug(`CREATE TABLE from: ${path.basename(filePath)}`);
    await _api.exec(sql);
  };

  const insertFromParquet = async (tableName, filePath) => {
    const sql = _buildInsertFromParquet(tableName, filePath);
    await _api.exec(sql);
  };

  const getRowCount = async (tableName) => {
    const rows = await _api.all(`SELECT count(*) AS cnt FROM ${tableName}`);
    return Number(rows[0]?.cnt ?? 0);
  };

  const getSchema = async (tableName) => {
    return _api.all(_buildSchemaQuery(tableName));
  };

  const getSchemaFromParquet = async (filePath) => {
    const norm = _normalizePath(filePath);
    return _api.all(`DESCRIBE SELECT * FROM read_parquet('${norm}') LIMIT 0`);
  };

  const runQuery = (sql) => _api.all(sql);

  const close = () =>
    new Promise((resolve) => {
      if (!_db) return resolve();
      _db.close((err) => {
        if (err) logger.warn(`DB close warning: ${err.message}`);
        _db = null;
        _api = null;
        logger.debug("DuckDB connection closed");
        resolve();
      });
    });

  const checkpoint = async () => {
    try {
      await _api.exec("CHECKPOINT");
      logger.debug("Checkpoint written");
    } catch (e) {
      logger.warn(`Checkpoint failed: ${e.message}`);
    }
  };

  return Object.freeze({
    open,
    applyPragmas,
    tableExists,
    createTableFromParquet,
    insertFromParquet,
    getRowCount,
    getSchema,
    getSchemaFromParquet,
    runQuery,
    checkpoint,
    close,
  });
};

module.exports = { createDbAdapter };
