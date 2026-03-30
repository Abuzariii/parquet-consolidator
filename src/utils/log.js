const chalk = require("chalk");

const LEVELS = Object.freeze({
  DEBUG: 0,
  INFO: 1,
  WARN: 2,
  ERROR: 3,
  FATAL: 4,
});

const _levelMeta = {
  DEBUG: { label: "DEBUG", color: chalk.gray },
  INFO: { label: "INFO ", color: chalk.cyan },
  WARN: { label: "WARN ", color: chalk.yellow },
  ERROR: { label: "ERROR", color: chalk.red },
  FATAL: { label: "FATAL", color: chalk.bgRed.white.bold },
};

const _pad2 = (n) => String(n).padStart(2, "0");

const _timestamp = () => {
  const d = new Date();
  return (
    `${d.getFullYear()}-${_pad2(d.getMonth() + 1)}-${_pad2(d.getDate())} ` +
    `${_pad2(d.getHours())}:${_pad2(d.getMinutes())}:${_pad2(
      d.getSeconds()
    )}.` +
    String(d.getMilliseconds()).padStart(3, "0")
  );
};

const createLogger = (clock, minLevel = "DEBUG") => {
  const _min = LEVELS[minLevel] ?? 0;

  const _emit = (levelKey, segments) => {
    if (LEVELS[levelKey] < _min) return;
    const meta = _levelMeta[levelKey];
    const ts = chalk.dim(_timestamp());
    const elapsed = chalk.dim(`[+${clock.elapsedFormatted()}]`);
    const tag = meta.color(`[${meta.label}]`);
    const msg = segments
      .map((s) =>
        typeof s === "object" ? JSON.stringify(s, null, 2) : String(s)
      )
      .join(" ");
    process.stdout.write(`${ts} ${elapsed} ${tag} ${msg}\n`);
  };

  const _buildProgressBar = (fraction, width = 40) => {
    const filled = Math.round(fraction * width);
    const empty = width - filled;
    const bar = chalk.green("█".repeat(filled)) + chalk.dim("░".repeat(empty));
    return `[${bar}]`;
  };

  const debug = (...args) => _emit("DEBUG", args);
  const info = (...args) => _emit("INFO", args);
  const warn = (...args) => _emit("WARN", args);
  const error = (...args) => _emit("ERROR", args);
  const fatal = (...args) => _emit("FATAL", args);

  const banner = (title) => {
    const line = chalk.bold.blue("═".repeat(72));
    const pad = Math.floor((72 - title.length - 2) / 2);
    const centered =
      " ".repeat(pad) + chalk.bold.white(title) + " ".repeat(pad);
    process.stdout.write(`\n${line}\n ${centered}\n${line}\n\n`);
  };

  const progress = (processed, total, clock) => {
    const fraction = total > 0 ? processed / total : 0;
    const pct = (fraction * 100).toFixed(2);
    const bar = _buildProgressBar(fraction);
    const etaStr = clock.eta(fraction);
    const elapsed = clock.elapsedFormatted();
    const ts = chalk.dim(_timestamp());
    process.stdout.write(
      `${ts} ${chalk.dim(`[+${elapsed}]`)} ${chalk.bold.magenta(
        "[PROGRESS]"
      )} ` +
        `${bar} ${chalk.bold.white(pct + "%")} ` +
        `${chalk.dim(`(${processed}/${total} files)`)} ` +
        `${chalk.dim(`ETA: ${etaStr}`)}\n`
    );
  };

  const section = (title) => {
    const line = chalk.dim("─".repeat(60));
    const ts = chalk.dim(_timestamp());
    const elapsed = chalk.dim(`[+${clock.elapsedFormatted()}]`);
    process.stdout.write(`\n${ts} ${elapsed} ${line}\n`);
    process.stdout.write(
      `${ts} ${elapsed} ${chalk.bold.yellow("  ▶ " + title)}\n`
    );
    process.stdout.write(`${ts} ${elapsed} ${line}\n`);
  };

  return Object.freeze({
    debug,
    info,
    warn,
    error,
    fatal,
    banner,
    progress,
    section,
  });
};

module.exports = { createLogger, LEVELS };
