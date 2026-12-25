/**
 * Arupa 3.0 MCP 域 facade（`dsh-doubao-memory/mcp`）。
 * 零外部依赖、零 DSH/Cordis 依赖。
 */

export {
  MCP_PROTOCOL_VERSION,
  MAX_HTTP_BODY_BYTES,
  MIN_TOKEN_LENGTH,
  isLoopbackHost,
  normalizeBindHost,
  generateAuthToken,
  isStrongToken,
  verifyBearerToken,
  validateHttpRequest,
  readBoundedJsonBody,
} from './security.js'

export { createArupaMcpCore } from './handlers.js'
export { createJsonRpcDispatcher } from './protocol.js'
export { startStdioServer, startHttpServer } from './server.js'
