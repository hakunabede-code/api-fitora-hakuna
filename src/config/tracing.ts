import { NodeSDK } from '@opentelemetry/sdk-node'
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions'
import { env } from './env.js'
import logger from '../config/logger.js'

let sdk: NodeSDK | null = null

export function startTracing(): void {
  if (!env.OTEL_ENABLED) return
  const url =
    (env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim() || '') ||
    'http://localhost:4318/v1/traces'

  sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: env.OTEL_SERVICE_NAME,
    }),
    traceExporter: new OTLPTraceExporter({ url }),
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-fs': { enabled: false },
      }),
    ],
  })
  sdk.start()
  logger.info({ url, serviceName: env.OTEL_SERVICE_NAME }, 'OpenTelemetry tracing started')
}

export async function shutdownTracing(): Promise<void> {
  if (!sdk) return
  try {
    await sdk.shutdown()
    logger.info('OpenTelemetry tracing shut down')
  } catch (err) {
    logger.warn({ err }, 'OpenTelemetry shutdown warning')
  } finally {
    sdk = null
  }
}
