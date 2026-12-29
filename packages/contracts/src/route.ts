import type { z } from 'zod';

type Schema = z.ZodType;
export interface RouteResponse {
  description: string;
  schema?: Schema;
  contentType?: string;
}
export interface Route {
  method: 'get' | 'post' | 'put' | 'patch' | 'delete';
  path: string;
  summary: string;
  tag: string;
  access: 'public' | 'session' | 'staff' | 'member' | 'provider';
  params?: z.ZodObject;
  query?: z.ZodObject;
  headers?: z.ZodObject;
  body?: Schema;
  responses: Record<number, RouteResponse>;
}
/** Keeps the exact type of every schema while checking the shape. */
export const route = <const R extends Route>(r: R): R => r;
