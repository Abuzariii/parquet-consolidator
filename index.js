const path = require("path");
const { createOrchestrator } = require("./src/core/orchestrator");
const { createStateManager } = require("./src/utils/state");
const { createLogger } = require("./src/utils/log");
const { createClock } = require("./src/utils/clock");

const ROOT = path.resolve(__dirname);
const DATA_DIR = path.join(ROOT, "data");
const OUTPUT_PATH = path.join(ROOT, "output.duckdb");
const TARGET_RUNTIME_MS = 6 * 24 * 60 * 60 * 1000;

const clock = createClock();
const logger = createLogger(clock);

process.on("uncaughtException", (err) => {
  logger.fatal(`Uncaught exception: ${err.message}`);
  if (err.stack) logger.fatal(err.stack);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  logger.fatal(`Unhandled rejection: ${reason}`);
  process.exit(1);
});

process.on("SIGINT", () => {
  logger.warn("SIGINT received — shutting down gracefully");
  process.exit(0);
});

process.on("SIGTERM", () => {
  logger.warn("SIGTERM received — shutting down gracefully");
  process.exit(0);
});

(async () => {
  logger.banner("PARQUET CONSOLIDATION ENGINE  v2.1.4");
  logger.info(`Data directory   : ${DATA_DIR}`);
  logger.info(`Output database  : ${OUTPUT_PATH}`);

  const state = createStateManager(clock, logger, OUTPUT_PATH);

  const orchestrator = createOrchestrator({
    dataDir: DATA_DIR,
    outputPath: OUTPUT_PATH,
    targetRuntimeMs: TARGET_RUNTIME_MS,
    clock,
    logger,
    state,
  });

  try {
    await orchestrator.initialize();
    await orchestrator.execute();
  } catch (err) {
    logger.fatal(`Top-level error: ${err.message}`);
    if (err.stack) logger.fatal(err.stack);
    process.exit(1);
  }
})();
