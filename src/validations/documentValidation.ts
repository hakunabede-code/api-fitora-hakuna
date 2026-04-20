import { z } from 'zod'
import { entityIdSchema } from './shared/id.validation.js'

export const documentIdParamsSchema = z.object({
  documentId: entityIdSchema('Invalid document ID format'),
})

export const uploadCategorySchema = z.object({
  category: z.enum(['PROFILE_PICTURE', 'ACTIVITY_MEDIA', 'DOCUMENT', 'OTHER'], {
    message: 'Category must be one of: PROFILE_PICTURE, ACTIVITY_MEDIA, DOCUMENT, OTHER',
  }),
})

/** Display name only — storage path is unchanged. */
export const updateDocumentOriginalNameSchema = z.object({
  originalName: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(255, 'Name must be at most 255 characters'),
})
