"use strict";

class AppError extends Error {
  /** `code` is a stable machine-readable reason (e.g. "module_disabled") for the apps to branch on. */
  constructor(message, statusCode, code) {
    super(message);
    this.statusCode = statusCode;
    this.status = `${statusCode}`.startsWith("4") ? "fail" : "error";
    this.code = code;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;
