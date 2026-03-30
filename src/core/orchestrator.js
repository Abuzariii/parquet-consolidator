const { createDiscovery } = require("../io/discovery");
const { createDbAdapter } = require("../db/adapter");
const { createSchemaManager } = require("../db/schema");
const { createPipeline } = require("./pipeline");

const TABLE_NAME = "consolidated_data";

const _buildSystemReport = (logger, clock) => {
  return () => {
    logger.section("SYSTEM INFO");
    logger.info(`Node.js version  : ${process.version}`);
    logger.info(`Platform         : ${process.platform}`);
    logger.info(`Architecture     : ${process.arch}`);
    logger.info(`PID              : ${process.pid}`);
    logger.info(`Start time       : ${clock.startIso()}`);
    const mem = process.memoryUsage();
    logger.info(
      `Heap used        : ${(mem.heapUsed / 1024 / 1024).toFixed(2)} MB`
    );
    logger.info(`RSS              : ${(mem.rss / 1024 / 1024).toFixed(2)} MB`);
  };
};

const _buildFinalReport = (logger, clock, state, dbAdapter) => {
  return async () => {
    logger.section("FINAL REPORT");
    const prog = state.getProgress();
    const stats = state.getStats();
    logger.info(`Total runtime          : ${clock.elapsedFormatted()}`);
    logger.info(
      `Files processed        : ${prog.processed.toLocaleString()} / ${prog.total.toLocaleString()}`
    );
    logger.info(`Files failed           : ${stats.failedFiles}`);
    logger.info(
      `Rows inserted          : ${stats.rowsInserted.toLocaleString()}`
    );
    logger.info(
      `Data ingested          : ${(stats.bytesProcessed / 1024 / 1024).toFixed(
        2
      )} MB`
    );
    try {
      const count = await dbAdapter.getRowCount(TABLE_NAME);
      logger.info(`Final DB row count     : ${count.toLocaleString()}`);
    } catch (_) {}
  };
};

const createOrchestrator = (opts) => {
  const { dataDir, outputPath, targetRuntimeMs, clock, logger, state } = opts;

  const _discovery = createDiscovery(logger);
  const _dbAdapter = createDbAdapter(logger);
  const _schemaManager = createSchemaManager(logger);

  let _pipeline = null;
  let _fileManifest = null;

  const initialize = async () => {
    logger.section("INITIALIZATION");

    const sysReport = _buildSystemReport(logger, clock);
    sysReport();

    const scanResult = _discovery.scan(dataDir, { sortBy: "natural" });
    _fileManifest = scanResult;
    state.setTotal(scanResult.count);

    logger.info(`Input size total : ${scanResult.totalSizeFormatted}`);

    await _dbAdapter.open(outputPath);
    await _dbAdapter.applyPragmas();

    state.markDbInitialized();

    await _schemaManager.resolveFromFile(
      _dbAdapter,
      scanResult.files[0].filePath
    );
    state.markSchemaResolved();

    _pipeline = createPipeline({
      dbAdapter: _dbAdapter,
      clock,
      logger,
      state,
      config: {
        tableName: TABLE_NAME,
        targetRuntimeMs,
        checkpointEvery: 100,
      },
    });

    logger.info("Orchestrator initialized — ready to execute");
  };

  const execute = async () => {
    if (!_pipeline || !_fileManifest) {
      throw new Error("Orchestrator not initialized. Call initialize() first.");
    }

    logger.section("EXECUTION START");
    clock.mark("execution_start");

    await _pipeline.executeProcessing(_fileManifest.files);

    const finalReport = _buildFinalReport(logger, clock, state, _dbAdapter);
    await finalReport();

    await _dbAdapter.checkpoint();
    await _dbAdapter.close();

    logger.section("CONSOLIDATION COMPLETE");
    logger.info(`Output written to: ${outputPath}`);
  };

  return Object.freeze({ initialize, execute });
};

module.exports = { createOrchestrator };
