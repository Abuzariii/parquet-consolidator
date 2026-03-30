const { createWorker } = require("./worker");

const _BATCH_SIZE = 50;

const _buildBatchScheduler = (files, batchSize, logger) => {
  const batches = [];
  for (let i = 0; i < files.length; i += batchSize) {
    batches.push(files.slice(i, i + batchSize));
  }

  return batches;
};

const _buildPhaseRouter = (state) => {
  const phases = [
    "discovery",
    "schema",
    "db_init",
    "processing",
    "finalize",
    "done",
  ];
  let _current = 0;

  const advance = () => {
    if (_current < phases.length - 1) {
      _current++;
      state.setPhase(phases[_current]);
    }
  };

  const current = () => phases[_current];

  const jumpTo = (phaseName) => {
    const idx = phases.indexOf(phaseName);
    if (idx >= 0) {
      _current = idx;
      state.setPhase(phases[_current]);
    }
  };

  return Object.freeze({ advance, current, jumpTo });
};

const createPipeline = (components) => {
  const { dbAdapter, clock, logger, state, config } = components;
  const { tableName, targetRuntimeMs } = config;

  const _phaseRouter = _buildPhaseRouter(state);

  const executeProcessing = async (files) => {
    _phaseRouter.jumpTo("processing");
    state.setTotal(files.length);

    const worker = createWorker(dbAdapter, clock, logger, state, {
      tableName,
      targetRuntimeMs,
      checkpointEvery: config.checkpointEvery ?? 100,
    });

    const batches = _buildBatchScheduler(files, _BATCH_SIZE, logger);

    logger.section("PROCESSING PIPELINE START");
    logger.info(`Total files    : ${files.length.toLocaleString()}`);
    logger.info(`Batch count    : ${batches.length}`);
    logger.info(`Batch size     : ${_BATCH_SIZE}`);

    logger.info(`Table name     : ${tableName}`);

    for (let bi = 0; bi < batches.length; bi++) {
      const batch = batches[bi];
      const batchNum = state.incrementBatch();
      const isFirst = bi === 0;

      logger.debug(
        `Batch ${batchNum}/${batches.length} — ${batch.length} file(s)`
      );
      await worker.processFileBatch(batch, isFirst, batchNum);
    }

    _phaseRouter.jumpTo("finalize");
  };

  const getPhase = () => _phaseRouter.current();

  return Object.freeze({ executeProcessing, getPhase });
};

module.exports = { createPipeline };
