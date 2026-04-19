/**
 * Student list/detail payloads exposed to clients.
 *
 * **Contract:** Handlers must map Prisma/service rows through `dto/mappers/*` (or
 * equivalent) before sending JSON — do not return raw query results.
 */

export type StudentCourseSummary = {
  courseId: string
  courseCode: string
  courseName: string
}

export type StudentUserSummary = {
  userId: string
  name: string | null
  status: string
  type: string
  email?: string
}

export type StudentListItem = {
  studentId: string
  studentNumber: string | null
  mykadNumber: string | null
  course: StudentCourseSummary
  user: StudentUserSummary
}

export type StudentDetailResponse = StudentListItem & {
  documents?: unknown[]
}
