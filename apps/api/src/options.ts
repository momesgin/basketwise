/**
 * Fastify options shared by the server and its tests. By default Fastify's
 * validator silently drops unknown fields; we'd rather refuse them, so a
 * client that sends something unexpected finds out.
 */
export const fastifyOptions = { ajv: { customOptions: { removeAdditional: false as const } } };
