/*
|--------------------------------------------------------------------------
| Environment variables service
|--------------------------------------------------------------------------
|
| The `Env.create` method creates an instance of the Env service. The
| service validates the environment variables and also cast values
| to JavaScript data types.
|
*/

import { Env } from '@adonisjs/core/env'

export default await Env.create(new URL('../', import.meta.url), {
  NODE_ENV: Env.schema.enum(['development', 'production', 'test'] as const),
  PORT: Env.schema.number(),
  APP_KEY: Env.schema.string(),
  HOST: Env.schema.string({ format: 'host' }),
  LOG_LEVEL: Env.schema.string(),

  /*
  |----------------------------------------------------------
  | Variables for configuring session package
  |----------------------------------------------------------
  */
  SESSION_DRIVER: Env.schema.enum(['cookie', 'memory'] as const),

  /*
  |----------------------------------------------------------
  | Variables for configuring database connection
  |----------------------------------------------------------
  */
  DB_HOST: Env.schema.string({ format: 'host' }),
  DB_PORT: Env.schema.number(),
  DB_USER: Env.schema.string(),
  DB_PASSWORD: Env.schema.string.optional(),
  DB_DATABASE: Env.schema.string(),

  /*
  |----------------------------------------------------------
  | Variables for configuring ally package
  |----------------------------------------------------------
  */
  GOOGLE_CLIENT_ID: Env.schema.string.optional(),
  GOOGLE_CLIENT_SECRET: Env.schema.string.optional(),
  TWITTER_CLIENT_ID: Env.schema.string.optional(),
  TWITTER_CLIENT_SECRET: Env.schema.string.optional(),

  VIDEO_METADATA_EDITOR_ID: Env.schema.string.optional(),
  WAITLIST_TRUSTED_PROXY_HOST: Env.schema.string.optional({ format: 'host' }),
  EMBEDDINGS_ENABLED: Env.schema.string.optional(),

  BREVO_API_KEY: Env.schema.string.optional(),
  BREVO_RESET_SENDER_EMAIL: Env.schema.string.optional({ format: 'email' }),
  PASSWORD_RESET_ORIGIN: Env.schema.string.optional(),
  BREVO_BETA_LIST_ID: Env.schema.number.optional(),
  BREVO_WELCOME_TEMPLATE_ID: Env.schema.number.optional(),

  R2_ACCESS_KEY_ID: Env.schema.string.optional(),
  R2_SECRET_ACCESS_KEY: Env.schema.string.optional(),
  R2_ENDPOINT: Env.schema.string.optional(),
  R2_PRIVATE_BUCKET: Env.schema.string.optional(),
  R2_PRIVATE_ACCESS_KEY_ID: Env.schema.string.optional(),
  R2_PRIVATE_SECRET_ACCESS_KEY: Env.schema.string.optional(),
  R2_BUCKET: Env.schema.string.optional(),
  R2_PUBLIC_URL: Env.schema.string.optional(),
  R2_REGION: Env.schema.string.optional(),
})
