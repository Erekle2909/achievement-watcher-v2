'use strict';

class DllManagerError extends Error {
  constructor(code, userMessage, remediation, meta) {
    super(userMessage);
    this.code = code;
    this.userMessage = userMessage;
    this.remediation = remediation;
    this.meta = meta || {};
  }
}

class GameRunningError extends DllManagerError {
  constructor({ gameName }) {
    super(
      'GAME_RUNNING',
      `Close **${gameName}** first and try again.`,
      { label: 'Retry', action: 'retry-when-gone' },
      { gameName }
    );
  }
}

class AvQuarantineError extends DllManagerError {
  constructor({ installFolder }) {
    super(
      'AV_QUARANTINE',
      `Windows blocked a file operation in **${installFolder}**. Review the detection in Windows Security before retrying.`,
      {
        label: 'View Microsoft docs',
        docUrl: 'https://learn.microsoft.com/en-us/defender-endpoint/configure-exclusions-microsoft-defender-antivirus',
        retryLabel: 'Retry'
      },
      { installFolder }
    );
  }
}

class AccessDeniedError extends DllManagerError {
  constructor() {
    super(
      'ACCESS_DENIED',
      "AW cannot modify these game files. Close programs using them and check the folder permissions.",
      { label: 'Retry', action: 'retry' },
      {}
    );
  }
}

class DiskFullError extends DllManagerError {
  constructor({ requiredBytes }) {
    const mb = Math.max(1, Math.ceil((requiredBytes || 0) / (1024 * 1024)));
    super(
      'DISK_FULL',
      `Not enough space for backup. Free ${mb} MB and try again.`,
      { label: 'Retry', action: 'retry' },
      { requiredBytes }
    );
  }
}

class HashMismatchError extends DllManagerError {
  constructor({ backupPath }) {
    super(
      'HASH_MISMATCH',
      'The replacement failed checksum verification. The original game files are unchanged.',
      { label: 'Check the DLL bank', action: 'check-bank' },
      { backupPath }
    );
  }
}

class UnknownSwapError extends DllManagerError {
  constructor({ cause }) {
    const safeMsg = cause?.message ?? String(cause ?? 'unknown');
    super(
      'UNKNOWN',
      `Unexpected error: ${safeMsg}. See %APPDATA%\\Achievement Watcher\\logs\\dll-manager.log.`,
      { label: 'Open log folder', action: 'open-log' },
      { cause }
    );
    this.cause = cause;
  }
}

module.exports = {
  DllManagerError,
  GameRunningError,
  AvQuarantineError,
  AccessDeniedError,
  DiskFullError,
  HashMismatchError,
  UnknownSwapError,
};
