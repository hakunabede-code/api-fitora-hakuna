import { AppError } from './AppError.js'

/** 401-style auth failures (optional specialization for logging / handling). */
export class UnauthorizedError extends AppError {
  constructor(message = 'Unauthorized', errorCode = 'UNAUTHORIZED_401') {
    super(message, 401, errorCode)
  }
}

/** 403 permission denied. */
export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden', errorCode = 'FORBIDDEN_403') {
    super(message, 403, errorCode)
  }
}

/** 404 missing entity. */
export class NotFoundError extends AppError {
  constructor(message = 'Not found', errorCode = 'NOT_FOUND_404') {
    super(message, 404, errorCode)
  }
}

/** 409 conflict (duplicates, etc.). */
export class ConflictError extends AppError {
  constructor(message = 'Conflict', errorCode = 'CONFLICT_409') {
    super(message, 409, errorCode)
  }
}

/** 400 validation / bad input (domain-level; Zod failures still use AppError from middleware). */
export class ValidationError extends AppError {
  constructor(message: string, errorCode = 'VALIDATION_ERROR_400') {
    super(message, 400, errorCode)
  }
}
