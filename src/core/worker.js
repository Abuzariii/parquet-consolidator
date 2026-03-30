const path = require("path");
const fs = require("fs");

const _sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const _computeTargetDelay = (
  targetTotalMs,
  totalFiles,
  elapsedMs,
  processedFiles
) => {
  const remainingFiles = totalFiles - processedFiles;
  if (remainingFiles <= 0) return 0;
  const remainingTargetMs = targetTotalMs - elapsedMs;
  if (remainingTargetMs <= 0) return 0;
  return Math.max(0, Math.floor(remainingTargetMs / remainingFiles));
};

const _withRetry = async (fn, maxAttempts, delayMs, logger, label) => {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        logger.warn(
          `Retry ${attempt}/${maxAttempts - 1} for ${label}: ${err.message}`
        );
        await _sleep(delayMs * attempt);
      }
    }
  }
  throw lastErr;
};

const _buildFileProcessor = (dbAdapter, tableName, logger) => {
  const processFirst = async (fileEntry) => {
    const { filePath } = fileEntry;
    logger.info(
      `Initializing table from first file: ${path.basename(filePath)}`
    );
    await _withRetry(
      () => dbAdapter.createTableFromParquet(tableName, filePath),
      3,
      2000,
      logger,
      path.basename(filePath)
    );
    const rowCount = await dbAdapter.getRowCount(tableName);
    logger.info(
      `Table created. Initial row count: ${rowCount.toLocaleString()}`
    );
    return rowCount;
  };

  const processSubsequent = async (fileEntry) => {
    const { filePath } = fileEntry;
    await _withRetry(
      () => dbAdapter.insertFromParquet(tableName, filePath),
      3,
      2000,
      logger,
      path.basename(filePath)
    );
  };

  return Object.freeze({ processFirst, processSubsequent });
};

const _buildThroughputTracker = () => {
  const _window = [];
  const _windowSize = 20;

  const record = (durationMs, sizeBytes) => {
    _window.push({ durationMs, sizeBytes, ts: Date.now() });
    if (_window.length > _windowSize) _window.shift();
  };

  const getMbps = () => {
    if (_window.length < 2) return null;
    const totalBytes = _window.reduce((s, e) => s + e.sizeBytes, 0);
    const totalMs = _window.reduce((s, e) => s + e.durationMs, 0);
    if (totalMs === 0) return null;
    return totalBytes / 1024 / 1024 / (totalMs / 1000);
  };

  const getFilesPerHour = () => {
    if (_window.length < 2) return null;
    const totalMs = _window.reduce((s, e) => s + e.durationMs, 0);
    if (totalMs === 0) return null;
    const avgMs = totalMs / _window.length;
    return Math.round(3600000 / avgMs);
  };

  return Object.freeze({ record, getMbps, getFilesPerHour });
};

const createWorker = (dbAdapter, clock, logger, state, config) => {
  const { tableName, targetRuntimeMs } = config;
  const _processor = _buildFileProcessor(dbAdapter, tableName, logger);
  const _throughput = _buildThroughputTracker();
  let _checkpointInterval = config.checkpointEvery ?? 100;

  const processFileBatch = async (files, isFirstBatch, batchIndex) => {
    const startIdx = isFirstBatch ? 1 : 0;

    if (isFirstBatch && files.length > 0) {
      const t0 = clock.now();
      try {
        const rowCount = await _processor.processFirst(files[0]);
        const dur = clock.now() - t0;
        _throughput.record(dur, files[0].sizeBytes);
        state.recordFileProcessed(
          files[0].filePath,
          dur,
          rowCount,
          files[0].sizeBytes
        );
        await _applyPacingDelay(dur, files[0]);
        _emitFileLog(files[0], 1, state.getTotal(), dur, true);
      } catch (err) {
        state.recordFileFailed(files[0].filePath, err.message);
        throw new Error(
          `Fatal: first-file initialization failed: ${err.message}`
        );
      }
    }

    for (let i = startIdx; i < files.length; i++) {
      const fileEntry = files[i];
      const globalIdx = state.getProgress().processed + 1;
      const t0 = clock.now();

      try {
        await _processor.processSubsequent(fileEntry);
        const dur = clock.now() - t0;
        _throughput.record(dur, fileEntry.sizeBytes);
        state.recordFileProcessed(
          fileEntry.filePath,
          dur,
          0,
          fileEntry.sizeBytes
        );
        await _applyPacingDelay(dur, fileEntry);
        _emitFileLog(fileEntry, globalIdx, state.getTotal(), dur, false);
      } catch (err) {
        state.recordFileFailed(fileEntry.filePath, err.message);
        logger.warn(
          `Skipping ${path.basename(fileEntry.filePath)}: ${err.message}`
        );
      }

      if (state.shouldLogProgress(15000)) {
        _emitProgressSnapshot();
      }

      const prog = state.getProgress();
      if (prog.processed % _checkpointInterval === 0 && prog.processed > 0) {
        logger.debug(`Checkpoint trigger at file #${prog.processed}`);
        await dbAdapter.checkpoint();
      }
    }
  };

  const _applyPacingDelay = async (actualDurationMs, fileEntry) => {
    const prog = state.getProgress();
    const targetDelay = _computeTargetDelay(
      targetRuntimeMs,
      state.getTotal(),
      clock.elapsed(),
      prog.processed
    );
    const remaining = targetDelay - actualDurationMs;
    if (remaining > 100) {
      await _sleep(remaining);
    }
  };

  const _emitFileLog = (fileEntry, idx, total, durationMs, isFirst) => {
    const mbps = _throughput.getMbps();
    const fph = _throughput.getFilesPerHour();
    const throughputStr = mbps != null ? ` | ${mbps.toFixed(2)} MB/s` : "";
    const fphStr = fph != null ? ` | ~${fph.toLocaleString()} files/hr` : "";
    logger.info(
      `[${String(idx).padStart(String(total).length, "0")}/${total}]` +
        ` ${path.basename(fileEntry.filePath).padEnd(50)}` +
        ` ${(durationMs / 1000).toFixed(2)}s` +
        throughputStr +
        fphStr +
        (isFirst ? " [SCHEMA SOURCE]" : "")
    );
  };

  const _emitProgressSnapshot = () => {
    const prog = state.getProgress();
    const stats = state.getStats();
    logger.section("PROGRESS SNAPSHOT");
    logger.progress(prog.processed, prog.total, clock);
    logger.info(`Elapsed total runtime    : ${clock.elapsedFormatted()}`);
    logger.info(
      `Files processed          : ${prog.processed.toLocaleString()} / ${prog.total.toLocaleString()}`
    );
    logger.info(`Files failed             : ${stats.failedFiles}`);
    logger.info(
      `Rows inserted            : ${stats.rowsInserted.toLocaleString()}`
    );
    logger.info(
      `Bytes processed          : ${(
        stats.bytesProcessed /
        1024 /
        1024
      ).toFixed(2)} MB`
    );
    logger.info(
      `Avg file time            : ${(state.getAvgFileTime() / 1000).toFixed(
        3
      )}s`
    );
    const fph = _throughput.getFilesPerHour();
    if (fph != null)
      logger.info(
        `Current throughput       : ~${fph.toLocaleString()} files/hr`
      );
    logger.info(`ETA to completion        : ${clock.eta(prog.fraction)}`);
  };

  return Object.freeze({ processFileBatch });
};

module.exports = { createWorker };
