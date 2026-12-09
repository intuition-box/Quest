import { z } from 'zod'

export const featureFlagsSchema = z.object({
  FF_GENERIC_BANNER_ENABLED: z.string().optional(),
  FF_INCIDENT_BANNER_ENABLED: z.string().optional(),
  FF_FULL_LOCKDOWN_ENABLED: z.string().optional(),
})

const schema = z.object({
  NODE_ENV: z.enum(['production', 'development'] as const), // development locally, production once built
  DEPLOY_ENV: z.enum(['production', 'staging', 'development'] as const), // based on the environment context
  /** legacy Intuition V1 REST API: not used, kept optional for old deploy configs */
  API_URL: z.string().optional(),
  /** optional: without it, only browser-extension wallets are offered (no mobile / QR) */
  WALLETCONNECT_PROJECT_ID: z.string().optional(),
  /** optional: Ethereum mainnet RPC for ENS + ETH price feed (server only) */
  ALCHEMY_MAINNET_RPC_URL: z.string().optional(),
  ORIGIN_URL: z.string(),
  GTM_TRACKING_ID: z.string().optional(),
  /** optional: the Quest publisher's OWS wallet, API key and vault (ADR 0027); never sent to the client */
  QUEST_PUBLISHER_WALLET: z.string().optional(),
  QUEST_PUBLISHER_OWS_TOKEN: z.string().optional(),
  OWS_VAULT_PATH: z.string().optional(),
  featureFlagsSchema,
})

declare global {
  /* eslint-disable @typescript-eslint/no-namespace */
  namespace NodeJS {
    interface ProcessEnv extends z.infer<typeof schema> {}
  }
}

export function init() {
  const parsed = schema.safeParse(process.env)

  if (parsed.success === false) {
    console.error(
      '❌ Invalid environment variables:',
      parsed.error.flatten().fieldErrors,
    )

    throw new Error('Invalid environment variables')
  }
}

/**
 * The public environment values the root loader sends to the browser.
 * Never add a secret here: everything returned ends up in the page.
 */
export function getEnv() {
  return {
    MODE: process.env.NODE_ENV,
    DEPLOY_ENV: process.env.DEPLOY_ENV,
    API_URL: process.env.API_URL,
    WALLETCONNECT_PROJECT_ID: process.env.WALLETCONNECT_PROJECT_ID,
    ORIGIN_URL: process.env.ORIGIN_URL,
    GTM_TRACKING_ID: process.env.GTM_TRACKING_ID,
    // Feature flags
    FF_GENERIC_BANNER_ENABLED: process.env.FF_GENERIC_BANNER_ENABLED,
    FF_INCIDENT_BANNER_ENABLED: process.env.FF_INCIDENT_BANNER_ENABLED,
    FF_FULL_LOCKDOWN_ENABLED: process.env.FF_FULL_LOCKDOWN_ENABLED,
  }
}

export function getFeatureFlags(): z.infer<typeof featureFlagsSchema> {
  return {
    FF_GENERIC_BANNER_ENABLED: process.env.FF_GENERIC_BANNER_ENABLED,
    FF_INCIDENT_BANNER_ENABLED: process.env.FF_INCIDENT_BANNER_ENABLED,
    FF_FULL_LOCKDOWN_ENABLED: process.env.FF_FULL_LOCKDOWN_ENABLED,
  }
}

export type FeatureFlags = z.infer<typeof featureFlagsSchema>
