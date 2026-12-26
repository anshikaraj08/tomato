import postgres from 'postgres';
import { config } from '../config.js';

const MAX_CONNECTIONS = 20;
const CONNECT_TIMEOUT_SECONDS = 10;
const STATEMENT_TIMEOUT_MS = 10_000;

export const sql = postgres(config.DATABASE_URL, {
  max: MAX_CONNECTIONS,
  connect_timeout: CONNECT_TIMEOUT_SECONDS,
  connection: { statement_timeout: STATEMENT_TIMEOUT_MS },
  onnotice: () => {},
});
