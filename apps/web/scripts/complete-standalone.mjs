// Next leaves browser files out of its standalone folder. Put them beside the server, so one
// folder runs the site in tests, in the container and on a host.
import { cp } from 'node:fs/promises';

const web = new URL('../', import.meta.url);
const out = new URL('.next/standalone/apps/web/', web);
await cp(new URL('public/', web), new URL('public/', out), { recursive: true });
await cp(new URL('.next/static/', web), new URL('.next/static/', out), { recursive: true });
