import { handle } from '@hono/aws-lambda'
import { app } from './app.js'

// The default app registry is DynamoDB-backed in Lambda
// (AWS_LAMBDA_FUNCTION_NAME is set by the runtime; create a table with
// the single-table schema in db/keys.ts — see docs/persona-spec.md).
export const handler = handle(app)
