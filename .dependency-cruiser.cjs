/** Module boundaries from docs/architecture.md, checked in CI. */
module.exports = {
  forbidden: [
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
    {
      name: 'domain-stays-pure',
      comment: 'Domain rules use no framework, database or network.',
      severity: 'error',
      from: { path: '^packages/domain/src', pathNot: '\\.test\\.ts$' },
      to: { path: '^(packages/(?!domain)|apps/)|node_modules/(?!.*temporal-polyfill)' },
    },
    {
      name: 'packages-never-import-apps',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'apps-never-import-each-other',
      severity: 'error',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    {
      name: 'worker-reads-drafts-only-in-timetable',
      comment: 'Each kind of message has one file that may read its tables.',
      severity: 'error',
      from: { path: '^apps/worker/src/', pathNot: '^apps/worker/src/timetable\\.ts$' },
      to: { path: '^packages/db/(src|dist)/schema/worship\\.' },
    },
    {
      name: 'web-never-touches-the-database',
      severity: 'error',
      from: { path: '^apps/web' },
      to: { path: '^packages/db|node_modules/(pg|drizzle-orm|pg-boss)/' },
    },
    // One owner per write: a module may use only its own tables, plus the shared public projections and audit.
    ...['worship', 'content', 'participation', 'facilities', 'education', 'care', 'finance'].map(
      (m) => ({
        name: `only-${m}-uses-${m}-tables`,
        severity: 'error',
        from: { path: '^apps/api/src/', pathNot: `^apps/api/src/${m}/` },
        to: { path: `^packages/db/(src|dist)/schema/${m}\\.` },
      }),
    ),
    {
      name: 'no-test-code-in-production',
      severity: 'error',
      from: {
        path: '^(apps|packages)/[^/]+/src',
        pathNot:
          '^packages/db/src/(testing|test-setup|fixtures|seed|cli)|^packages/telemetry/src/testing|^packages/payments/src/stand-in|\\.test\\.ts$',
      },
      to: { path: '^packages/[^/]+/(src|dist)/(testing|test-setup|fixtures|stand-in)' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(/dist/|\\.next/|/generated/|/node_modules/\\.)' },
    tsConfig: { fileName: 'tsconfig.lint.json' },
    enhancedResolveOptions: {
      conditionNames: ['source', 'import', 'types', 'default'],
      exportsFields: ['exports'],
      extensions: ['.ts', '.tsx', '.js', '.mjs'],
    },
    tsPreCompilationDeps: true,
  },
};
