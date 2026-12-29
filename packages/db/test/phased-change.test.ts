import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * During a release the old and the new program use the same database, and a rollback brings the old
 * one back. So a change may only add. Taking something away waits for a later release, and says why
 * it is safe by then:  -- safe-after: <release>, <reason>
 */
const REMOVES =
  /\b(drop\s+(table|column|schema|view|type|function|sequence)|rename\s+(to|column|constraint)|alter\s+column\s+\S+\s+(set\s+data\s+)?(type|set\s+not\s+null)|set\s+not\s+null)\b/i;
const NEW_REQUIRED = /add\s+column\s+(?!.*\bdefault\b).*\bnot\s+null\b/i;

function unsafe(migration: string): string[] {
  return migration
    .split('--> statement-breakpoint')
    .filter((s) => {
      const code = s.replace(/^\s*--(?!>).*$/gm, '');
      return (REMOVES.test(code) || NEW_REQUIRED.test(code)) && !/^\s*-- safe-after: \S+/m.test(s);
    })
    .map((s) => s.trim());
}

// Everything before 0014 came before the first release, when no older program could be running.
const folder = fileURLToPath(new URL('../migrations/', import.meta.url));
const released = readdirSync(folder).filter((f) => f.endsWith('.sql') && f >= '0014');

it.each(released)('%s leaves the running release working', (file) => {
  expect(unsafe(readFileSync(folder + file, 'utf8'))).toEqual([]);
});

describe('the check itself', () => {
  it.each([
    'ALTER TABLE "a"."b" DROP COLUMN "c";',
    'drop table a.b;',
    'alter table a.b rename to c;',
    'alter table a.b rename column c to d;',
    'ALTER TABLE "a"."b" ALTER COLUMN "c" SET DATA TYPE text;',
    'ALTER TABLE "a"."b" ALTER COLUMN "c" SET NOT NULL;',
    'ALTER TABLE "a"."b" ADD COLUMN "c" text NOT NULL;',
  ])('stops %s', (statement) => {
    expect(unsafe(`select 1;\n--> statement-breakpoint\n${statement}`)).toHaveLength(1);
  });
  it.each([
    'create table a.b (c text not null);',
    'ALTER TABLE "a"."b" ADD COLUMN "c" text;',
    `ALTER TABLE "a"."b" ADD COLUMN "c" text DEFAULT 'x' NOT NULL;`,
    '-- drop table a.b would be wrong here\nselect 1;',
    '-- safe-after: 1.4, nothing has read this column since 1.3\nalter table a.b drop column c;',
  ])('allows %s', (statement) => {
    expect(unsafe(statement)).toEqual([]);
  });
});
