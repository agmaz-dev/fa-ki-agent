/**
 * App version for OvertChat Feri. An explicit public value can identify a
 * custom build without requiring a second version file.
 */
export const APP_VERSION =
  process.env.NEXT_PUBLIC_OVERTCHAT_VERSION?.trim() || "0.38.0";
