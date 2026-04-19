/**
 * API response DTOs — use these (and mappers under `dto/mappers/`) so JSON payloads
 * never expose raw Prisma rows or internal columns. Controllers should map service
 * results to DTOs before calling `response()`.
 */
export type {
  StudentCourseSummary,
  StudentUserSummary,
  StudentListItem,
  StudentDetailResponse,
} from './student.dto.js'
export type { LecturerListItem, HeadLecturerListItem, LecturerCourseSummary, LecturerUserSummary } from './lecturer.dto.js'
export type { AuthUserPublic, MeResponse, TokensPayload, LoginSuccessResponse } from './auth.dto.js'
