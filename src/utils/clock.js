const createClock = () => {
  const _epoch = Date.now();
  const _marks = new Map();

  const _formatDuration = (ms) => {
    const totalSeconds = Math.floor(ms / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0 || days > 0) parts.push(`${String(hours).padStart(2, "0")}h`);
    parts.push(`${String(minutes).padStart(2, "0")}m`);
    parts.push(`${String(seconds).padStart(2, "0")}s`);
    return parts.join(" ");
  };

  const _estimateRemaining = (elapsed, progressFraction) => {
    if (progressFraction <= 0) return null;
    const totalEstimated = elapsed / progressFraction;
    const remaining = totalEstimated - elapsed;
    return remaining > 0 ? remaining : 0;
  };

  const now = () => Date.now();

  const elapsed = () => Date.now() - _epoch;

  const elapsedFormatted = () => _formatDuration(elapsed());

  const mark = (key) => {
    _marks.set(key, Date.now());
    return _marks.get(key);
  };

  const since = (key) => {
    const t = _marks.get(key);
    return t != null ? Date.now() - t : null;
  };

  const sinceFormatted = (key) => {
    const d = since(key);
    return d != null ? _formatDuration(d) : "N/A";
  };

  const eta = (progressFraction) => {
    const rem = _estimateRemaining(elapsed(), progressFraction);
    return rem != null ? _formatDuration(rem) : "---";
  };

  const startIso = () => new Date(_epoch).toISOString();

  const formatMs = (ms) => _formatDuration(ms);

  return Object.freeze({
    now,
    elapsed,
    elapsedFormatted,
    mark,
    since,
    sinceFormatted,
    eta,
    startIso,
    formatMs,
  });
};

module.exports = { createClock };
