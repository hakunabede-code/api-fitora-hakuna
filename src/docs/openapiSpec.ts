import { env } from '../config/env.js'

/**
 * OpenAPI 3.0 spec for Swagger UI at /api/v1/docs.
 * Extend paths/components as routes evolve.
 */
export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: `${env.APP_NAME} API`,
    description: 'REST API v1 — bearer JWT from Supabase (Authorization header or cookies per client).',
    version: env.API_VERSION,
  },
  servers: [{ url: '/api/v1', description: 'Current host' }],
  tags: [
    { name: 'Meta', description: 'API info and health' },
    { name: 'Auth', description: 'Registration, login, tokens, profile' },
    { name: 'Me', description: 'Current user profile' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Supabase access token',
      },
    },
    schemas: {
      ApiRoot: {
        type: 'object',
        properties: {
          message: { type: 'string' },
          version: { type: 'string' },
          apiVersion: { type: 'string' },
          timestamp: { type: 'string', format: 'date-time' },
        },
      },
      HealthOk: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['ok', 'degraded'] },
          database: { type: 'string', enum: ['connected', 'disconnected'] },
          cache: { type: 'string', enum: ['connected', 'disconnected'] },
          timestamp: { type: 'string', format: 'date-time' },
          uptime: { type: 'integer', description: 'Process uptime in seconds' },
        },
      },
      ErrorBody: {
        type: 'object',
        properties: {
          success: { type: 'boolean', example: false },
          message: { type: 'string' },
          errorCode: { type: 'string' },
          data: { nullable: true },
          errors: { type: 'array', items: { type: 'object' } },
        },
      },
    },
  },
  paths: {
    '/': {
      get: {
        tags: ['Meta'],
        summary: 'API welcome',
        responses: {
          '200': {
            description: 'OK',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ApiRoot' } } },
          },
        },
      },
    },
    '/health': {
      get: {
        tags: ['Meta'],
        summary: 'Health check',
        description: 'Verifies Postgres and Upstash Redis (timeouts: DB 3s, Redis 2s).',
        responses: {
          '200': {
            description: 'All dependencies reachable',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/HealthOk' } } },
          },
          '503': {
            description: 'Degraded — DB or Redis unreachable (use for load balancer / Render health checks)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/HealthOk' } } },
          },
        },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Auth'],
        summary: 'Register',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['username', 'email', 'password', 'confirmPassword'],
                properties: {
                  username: { type: 'string' },
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string', format: 'password' },
                  confirmPassword: { type: 'string', format: 'password' },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'Created' },
          '400': { description: 'Validation or conflict', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } } },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Login',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string', format: 'password' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'OK — sets cookies / returns tokens per implementation' },
          '401': { description: 'Invalid credentials', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } } },
        },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'],
        summary: 'Refresh session',
        description: 'Uses refresh cookie; rate-limited.',
        responses: {
          '200': { description: 'OK' },
          '401': { description: 'Unauthorized', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } } },
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Current user (auth namespace)',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': { description: 'User payload' },
          '401': { description: 'Unauthorized', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorBody' } } } },
        },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'],
        summary: 'Logout',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'OK' } },
      },
    },
  },
} as const
