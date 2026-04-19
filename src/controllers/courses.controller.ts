import type { Context } from 'hono'
import type { AppEnv } from '../types/context.js'
import { response } from '../helpers/response.js'
import { buildPagination } from '../helpers/pagination.js'
import * as coursesService from '../services/courses.service.js'
import { assertCanAccessCourse } from '../helpers/resourceAccess.js'
import type { PaginationQuery } from '../validations/shared/paginationSchema.js'

export const getCoursesForSelect = async (c: Context<AppEnv>): Promise<Response> => {
  const items = await coursesService.getForSelect()
  return response(c, 200, 'Courses retrieved successfully', items)
}

export const getAllCourses = async (c: Context<AppEnv>): Promise<Response> => {
  const { page, limit } = c.get('validatedQuery') as PaginationQuery
  const user = c.get('user')
  const { items, total } = await coursesService.getAll(page, limit, { type: user.type, userId: user.userId })
  const { meta, links } = buildPagination(c, page, limit, total)
  return response(c, 200, 'Courses retrieved successfully', items, null, [], meta, links)
}

export const getCourseById = async (c: Context<AppEnv>): Promise<Response> => {
  const { courseId } = c.get('validatedParams') as { courseId: string }
  const user = c.get('user')
  await assertCanAccessCourse(user.type, user.userId, courseId)
  const course = await coursesService.getById(courseId)
  return response(c, 200, 'Course retrieved successfully', course)
}

export const createCourse = async (c: Context<AppEnv>): Promise<Response> => {
  const data = c.get('validatedBody') as Parameters<typeof coursesService.create>[0]
  const course = await coursesService.create(data)
  return response(c, 201, 'Course created successfully', course)
}

export const updateCourse = async (c: Context<AppEnv>): Promise<Response> => {
  const { courseId } = c.get('validatedParams') as { courseId: string }
  const data = c.get('validatedBody') as Parameters<typeof coursesService.update>[1]
  const course = await coursesService.update(courseId, data)
  return response(c, 200, 'Course updated successfully', course)
}

export const deleteCourse = async (c: Context<AppEnv>): Promise<Response> => {
  const { courseId } = c.get('validatedParams') as { courseId: string }
  await coursesService.remove(courseId)
  return c.body(null, 204)
}
