import { careRoutes } from './care.js';
import { communityRoutes } from './community.js';
import { educationRoutes } from './education.js';
import { operationsRoutes } from './operations.js';
import { pilotRoutes } from './pilot.js';
import type { Route } from './route.js';

export const routes = {
  ...pilotRoutes,
  ...communityRoutes,
  ...operationsRoutes,
  ...educationRoutes,
  ...careRoutes,
} as const;
export type RouteName = keyof typeof routes;
export const allRoutes: readonly Route[] = Object.values(routes);
