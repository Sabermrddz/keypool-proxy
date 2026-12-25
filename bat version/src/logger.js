'use strict';
const fs = require('fs');

// Simple leveled logger. Writes to stdout and optionally to a log file.
// Secrets never reach the logger: callers pass key NAMES only.
function createLogger(logFile) {
  function emit(level, msg) {
    const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${msg}`;
    try {
      if (level === 'error') process.stderr.write(line + '\n');
      else process.stdout.write(line + '\n');
    } catch (_) { /* ignore stdout failures */ }
    if (logFile) {
      try { fs.appendFile(logFile, line + '\n', () => {}); } catch (_) { /* ignore */ }
    }
  }
  return {
    info: (msg) => emit('info', msg),
    warn: (msg) => emit('warn', msg),
    error: (msg) => emit('error', msg),
  };
}

module.exports = { createLogger };
