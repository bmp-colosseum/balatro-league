// The bot's single constant for the League web dashboard's production origin.
// The bot is a separate package from web/, so it cannot import web/lib/hosts.ts;
// web/lib/hosts.test.ts pins that the two constants agree. Zero-import on purpose so
// env.ts can use it as the WEB_BASE_URL default. The League has no www variant.

export const DEFAULT_WEB_BASE_URL = "https://league.bmpcolosseum.com";
