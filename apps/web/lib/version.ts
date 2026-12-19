/**
 * App version for FA KI Agent. An explicit public value can identify a
 * custom build without requiring a second version file.
 */
export const APP_VERSION =
  process.env.NEXT_PUBLIC_FA_KI_AGENT_VERSION?.trim() || "0.38.0";
