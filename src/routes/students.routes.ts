import { Hono } from 'hono'
import type { AppEnv } from '../types/context.js'
import * as studentsController from '../controllers/students.controller.js'
import { validateZod } from '../middleware/validateZod.middleware.js'
import { authenticate, authorize, requireVerifiedEmail } from '../middleware/auth.middleware.js'
import { studentParamsSchema, studentQuerySchema, createStudentSchema, updateStudentSchema } from '../validations/studentValidation.js'

const students = new Hono<AppEnv>()

students.use('*', authenticate, requireVerifiedEmail)

students.get('/', authorize('LECTURER', 'HEAD_LECTURER'), validateZod(studentQuerySchema, 'query'), studentsController.getAllStudents)
students.get('/:studentId', authorize('LECTURER', 'HEAD_LECTURER'), validateZod(studentParamsSchema, 'params'), studentsController.getStudentById)
students.post('/', authorize('HEAD_LECTURER'), validateZod(createStudentSchema, 'body'), studentsController.createStudent)
students.patch('/:studentId', authorize('HEAD_LECTURER'), validateZod(studentParamsSchema, 'params'), validateZod(updateStudentSchema, 'body'), studentsController.updateStudent)
students.delete('/:studentId', authorize('HEAD_LECTURER'), validateZod(studentParamsSchema, 'params'), studentsController.deleteStudent)

export default students
