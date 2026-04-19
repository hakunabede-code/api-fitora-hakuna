export { AppError, type ErrorDetail } from './AppError.js'
export { handlePrismaError } from './prismaErrors.js'
export {
  throwMappedSupabaseClientAuthError,
  supabaseFailureDetail,
  type ThrowMappedSupabaseAuthOptions,
} from './supabaseAuthErrorMap.js'
export {
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  ValidationError,
} from './domain.js'
