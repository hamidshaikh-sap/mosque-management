import { startTelemetry } from '@mosque/telemetry';
import { createApp } from './app.js';
import { readConfig } from './config.js';

const config = readConfig(process.env);
const telemetry = startTelemetry('api', process.env);
const app = await createApp(config, { telemetry });
await app.listen(config.API_PORT, config.API_HOST);
