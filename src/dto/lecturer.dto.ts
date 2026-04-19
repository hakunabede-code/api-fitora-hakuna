/**
 * Lecturer / head lecturer payloads exposed to clients.
 */

export type LecturerUserSummary = {
  userId: string
  name: string | null
  status: string
  email?: string
}

export type LecturerCourseSummary = {
  courseId: string
  courseCode: string
  courseName: string
}

export type LecturerListItem = {
  lecturerId: string
  staffNumber: string | null
  mykadNumber: string | null
  course: LecturerCourseSummary
  user: LecturerUserSummary
}

export type HeadLecturerListItem = {
  headLecturerId: string
  staffNumber: string | null
  mykadNumber: string | null
  user: LecturerUserSummary
}
