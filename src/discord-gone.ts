// Pure classifier for Discord REST errors meaning "the thing is already gone":
// 10008 Unknown Message, 10003 Unknown Channel. Takes `unknown` so it can sit
// directly in a catch block; imports nothing.
export function isDiscordGoneError(err: unknown): boolean {
  if (typeof err !== "object" || err === null || !("code" in err)) return false;
  const code = (err as { code?: unknown }).code;
  return code === 10008 || code === 10003;
}

// Unknown Message only (10008) -- for edits where the channel itself is fine.
export function isUnknownMessageError(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: unknown }).code === 10008;
}
