import { z } from "zod";

/**
 * Every variable the server reads. They are checked when the server loads
 * this module, which a built server does as it starts, so a malformed value
 * stops it there instead of failing the first request that reads it. An
 * empty value counts as unset, as the code reading it treats it. The
 * browser's values are `VITE_*`, read at build time, and are not here.
 */
const schema = z.object({
  /** production once built, development under `bun dev` */
  NODE_ENV: z.enum(["production", "development", "test"]).optional(),
  /** optional: without it, only browser-extension wallets are offered (no mobile / QR) */
  WALLETCONNECT_PROJECT_ID: z.string().optional(),
  /** optional: an Ethereum mainnet RPC for ENS names and the ETH price feed */
  ALCHEMY_MAINNET_RPC_URL: z
    .union([z.literal(""), z.string().url()])
    .optional(),
  /** creating a quest pins its atoms through the Intuition pin API, with this key */
  INTUITION_PIN_API_KEY: z.string().optional(),
  /** optional: the Quest publisher's OWS wallet, API key and vault (ADR 0027); never sent to the client */
  QUEST_PUBLISHER_WALLET: z.string().optional(),
  QUEST_PUBLISHER_OWS_TOKEN: z.string().optional(),
  OWS_VAULT_PATH: z.string().optional(),
});

declare global {
  namespace NodeJS {
    interface ProcessEnv extends z.infer<typeof schema> {}
  }
}

const checked = schema.safeParse(process.env);
if (!checked.success) {
  console.error(
    "Invalid environment variables:",
    checked.error.flatten().fieldErrors,
  );
  throw new Error("Invalid environment variables");
}

/**
 * The public environment values the root loader sends to the browser.
 * Never add a secret here: everything returned ends up in the page.
 */
export function getEnv() {
  return { WALLETCONNECT_PROJECT_ID: process.env.WALLETCONNECT_PROJECT_ID };
}
