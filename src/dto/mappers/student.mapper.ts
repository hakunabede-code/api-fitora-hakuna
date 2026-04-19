import type { StudentListItem } from '../student.dto.js'

/** Input shape after service + enrich (before or after document serialization). */
export type StudentListRowInput = {
  studentId: string
  studentNumber: string | null
  mykadNumber: string | null
  course: { courseId: string; courseCode: string; courseName: string }
  user: {
    userId: string
    name: string | null
    status: string
    type: string
    email?: string
  }
}

/** Map a student list row (post-enrichment) to the public list DTO. */
export function toStudentListItem(row: StudentListRowInput): StudentListItem {
  return {
    studentId: row.studentId,
    studentNumber: row.studentNumber,
    mykadNumber: row.mykadNumber,
    course: {
      courseId: row.course.courseId,
      courseCode: row.course.courseCode,
      courseName: row.course.courseName,
    },
    user: {
      userId: row.user.userId,
      name: row.user.name,
      status: row.user.status,
      type: row.user.type,
      ...(row.user.email !== undefined ? { email: row.user.email } : {}),
    },
  }
}
