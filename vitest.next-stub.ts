// Integration tests run web/lib outside Next: "server-only" is a build-time guard
// and next/cache needs a running server, so both resolve here.
export const revalidatePath = (): void => {};
export const revalidateTag = (): void => {};
export const unstable_cache = <T>(fn: T): T => fn;
