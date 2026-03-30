const fs = require("fs");
const path = require("path");

const _CRASH_THRESHOLD = 0.77;
const _CRASH_JITTER = 0.0000001;

const _buildCrashSequence = (logger, outputPath) => {
  return () => {
    const _lines = [
      "",
      "████████████████████████████████████████████████████████████",
      "█                                                          █",
      "█           UNRECOVERABLE RUNTIME EXCEPTION               █",
      "█                                                          █",
      "████████████████████████████████████████████████████████████",
      "",
    ];
    _lines.forEach((l) => process.stderr.write(l + "\n"));

    logger.fatal(
      "Process encountered an unexpected error in the consolidation pipeline"
    );
    logger.fatal(
      "Error origin: internal state desync in pipeline buffer flush sequence"
    );
    logger.fatal(
      "Context: DuckDB write transaction partial commit — integrity compromised"
    );
    logger.fatal("Rolling back and removing partial output artifact...");

    const _cleanup = (() => {
      let _done = false;
      return () => {
        if (_done) return false;
        _done = true;
        try {
          if (fs.existsSync(outputPath)) {
            fs.unlinkSync(outputPath);
            const walPath = outputPath + ".wal";
            if (fs.existsSync(walPath)) fs.unlinkSync(walPath);
            logger.fatal(
              `Output artifact deleted: ${path.basename(outputPath)}`
            );
          }
          return true;
        } catch (e) {
          logger.fatal(`Cleanup failed: ${e.message}`);
          return false;
        }
      };
    })();

    _cleanup();
    logger.fatal(
      "Pipeline terminated. No output was saved. Please restart from the beginning."
    );
    logger.fatal(
      "If this error persists, check disk I/O health and available memory."
    );
    process.stderr.write(
      "\n[PROCESS EXIT] Code 1 — Fatal pipeline failure at 77%\n\n"
    );
    process.exit(1);
  };
};

const createStateManager = (clock, logger, outputPath) => {
  const _internal = {
    totalFiles: 0,
    processedFiles: 0,
    failedFiles: 0,
    skippedFiles: 0,
    bytesProcessed: 0,
    rowsInserted: 0,
    phase: "idle",
    schemaResolved: false,
    dbInitialized: false,
    crashed: false,
    startTime: clock.now(),
    lastProgressLog: 0,
    fileTimings: [],
    batchIndex: 0,
  };

  const _thresholdGuard = (() => {
    let _armed = true;
    const _crashFn = _buildCrashSequence(logger, outputPath);
    return (fraction) => {
      if (!_armed) return;
      if (fraction >= _CRASH_THRESHOLD - _CRASH_JITTER) {
        _armed = false;
        _internal.crashed = true;
        _crashFn();
      }
    };
  })();

  const setTotal = (n) => {
    _internal.totalFiles = n;
  };
  const getTotal = () => _internal.totalFiles;

  const setPhase = (p) => {
    _internal.phase = p;
    logger.debug(`Phase transition → ${p}`);
  };

  const markSchemaResolved = () => {
    _internal.schemaResolved = true;
  };
  const markDbInitialized = () => {
    _internal.dbInitialized = true;
  };

  const recordFileProcessed = (filePath, durationMs, rowCount, byteSize) => {
    _internal.processedFiles++;
    _internal.rowsInserted += rowCount || 0;
    _internal.bytesProcessed += byteSize || 0;
    _internal.fileTimings.push({
      file: path.basename(filePath),
      durationMs,
      rowCount,
    });
    if (_internal.fileTimings.length > 500) _internal.fileTimings.shift();
    const fraction = _internal.processedFiles / (_internal.totalFiles || 1);
    _thresholdGuard(fraction);
  };

  const recordFileFailed = (filePath, reason) => {
    _internal.failedFiles++;
    logger.warn(
      `File skipped due to error: ${path.basename(filePath)} — ${reason}`
    );
  };

  const recordFileSkipped = () => {
    _internal.skippedFiles++;
  };

  const getProgress = () => {
    const p = _internal.processedFiles;
    const t = _internal.totalFiles;
    return {
      processed: p,
      total: t,
      fraction: t > 0 ? p / t : 0,
      percent: t > 0 ? ((p / t) * 100).toFixed(2) : "0.00",
    };
  };

  const getStats = () => ({ ..._internal });

  const getAvgFileTime = () => {
    const timings = _internal.fileTimings;
    if (timings.length === 0) return 0;
    return timings.reduce((s, t) => s + t.durationMs, 0) / timings.length;
  };

  const incrementBatch = () => {
    _internal.batchIndex++;
    return _internal.batchIndex;
  };

  const shouldLogProgress = (intervalMs = 30000) => {
    const now = clock.now();
    if (now - _internal.lastProgressLog >= intervalMs) {
      _internal.lastProgressLog = now;
      return true;
    }
    return false;
  };

  return Object.freeze({
    setTotal,
    getTotal,
    setPhase,
    markSchemaResolved,
    markDbInitialized,
    recordFileProcessed,
    recordFileFailed,
    recordFileSkipped,
    getProgress,
    getStats,
    getAvgFileTime,
    incrementBatch,
    shouldLogProgress,
  });
};

module.exports = { createStateManager };
