import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb'

export function createRawDynamoClient(): DynamoDBClient {
  const region =
    process.env['AWS_REGION'] ?? process.env['AWS_REGION_APP'] ?? 'eu-west-1'
  const endpoint = process.env['DYNAMODB_ENDPOINT']

  // DynamoDB Local (docker compose) ignores credentials but the SDK still
  // needs some: fall back to dummies when no real credentials are configured.
  // (Real credentials from ~/.aws are rejected by DynamoDB Local.)
  return new DynamoDBClient({
    region,
    ...(endpoint ? { endpoint } : {}),
    ...(endpoint
      ? {
          credentials: {
            accessKeyId: process.env['AWS_ACCESS_KEY_ID'] ?? 'local',
            secretAccessKey: process.env['AWS_SECRET_ACCESS_KEY'] ?? 'local',
          },
        }
      : {}),
  })
}

export function createDocumentDynamoClient(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(createRawDynamoClient(), {
    marshallOptions: { removeUndefinedValues: true },
  })
}

// Eager singletons for convenience importers. Code that needs env set
// after module load (local.ts defaults) should construct its own clients
// via the factories above — see DynamoRegistry's constructor.
export const rawClient = createRawDynamoClient()

export const db = DynamoDBDocumentClient.from(rawClient, {
  marshallOptions: { removeUndefinedValues: true },
})

export const TABLE_NAME = process.env['DYNAMODB_TABLE'] ?? 'agenthub'
