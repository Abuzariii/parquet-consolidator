const fs = require("fs");
const path = require("path");

const _walkDir = (dirPath, extensions, depth, maxDepth) => {
  const results = [];
  if (depth > maxDepth) return results;
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch (_) {
    return results;
  }
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const sub = _walkDir(full, extensions, depth + 1, maxDepth);
      sub.forEach((f) => results.push(f));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (extensions.includes(ext)) {
        try {
          const stat = fs.statSync(full);
          results.push({
            filePath: full,
            name: entry.name,
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
          });
        } catch (_) {}
      }
    }
  }
  return results;
};

const _sortStrategy = (strategy) => {
  const strategies = {
    name: (a, b) => a.name.localeCompare(b.name),
    size_asc: (a, b) => a.sizeBytes - b.sizeBytes,
    size_desc: (a, b) => b.sizeBytes - a.sizeBytes,
    mtime: (a, b) => a.mtimeMs - b.mtimeMs,
    natural: (a, b) => {
      const _natRe = /(\d+)/g;
      const aParts = a.name.split(_natRe);
      const bParts = b.name.split(_natRe);
      for (let i = 0; i < Math.min(aParts.length, bParts.length); i++) {
        const aNum = parseInt(aParts[i], 10);
        const bNum = parseInt(bParts[i], 10);
        if (!isNaN(aNum) && !isNaN(bNum)) {
          if (aNum !== bNum) return aNum - bNum;
        } else {
          const cmp = aParts[i].localeCompare(bParts[i]);
          if (cmp !== 0) return cmp;
        }
      }
      return aParts.length - bParts.length;
    },
  };
  return strategies[strategy] ?? strategies.natural;
};

const _computeTotalSize = (files) => files.reduce((s, f) => s + f.sizeBytes, 0);

const _formatBytes = (bytes) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(3)} GB`;
};

const createDiscovery = (logger) => {
  const scan = (dataDir, opts = {}) => {
    const extensions = opts.extensions ?? [".parquet"];
    const sortBy = opts.sortBy ?? "natural";
    const maxDepth = opts.maxDepth ?? 8;

    logger.section("FILE DISCOVERY");
    logger.info(`Scanning directory: ${dataDir}`);
    logger.info(`Extensions: ${extensions.join(", ")}`);
    logger.info(`Sort strategy: ${sortBy}`);

    if (!fs.existsSync(dataDir)) {
      throw new Error(`Data directory does not exist: ${dataDir}`);
    }

    const raw = _walkDir(dataDir, extensions, 0, maxDepth);
    logger.debug(`Raw discovered entries: ${raw.length}`);

    const sorted = [...raw].sort(_sortStrategy(sortBy));
    const totalSize = _computeTotalSize(sorted);

    logger.info(`Discovered ${sorted.length} parquet file(s)`);
    logger.info(`Total input size: ${_formatBytes(totalSize)}`);

    if (sorted.length === 0) {
      throw new Error(`No parquet files found in: ${dataDir}`);
    }

    logger.debug(
      `First file: ${sorted[0].name} (${_formatBytes(sorted[0].sizeBytes)})`
    );
    logger.debug(
      `Last file: ${sorted[sorted.length - 1].name} (${_formatBytes(
        sorted[sorted.length - 1].sizeBytes
      )})`
    );

    return {
      files: sorted,
      count: sorted.length,
      totalSizeBytes: totalSize,
      totalSizeFormatted: _formatBytes(totalSize),
    };
  };

  const partitionIntoBatches = (files, batchSize) => {
    const batches = [];
    for (let i = 0; i < files.length; i += batchSize) {
      batches.push(files.slice(i, i + batchSize));
    }
    return batches;
  };

  return Object.freeze({ scan, partitionIntoBatches });
};

module.exports = { createDiscovery };
