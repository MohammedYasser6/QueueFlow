// Architecture rules for QueueFlow, checked automatically by `npm run check:arch`.
// They enforce the layer boundaries of the design (section 5.2, ADR-001):
//   domain -> nothing;  application -> domain;  adapters / http / worker -> application + domain;
//   nothing imports http.  Test files (api/test) are not checked.

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'domain-is-pure',
      comment:
        'The domain holds the pure business rules (state machine, policies, ports). It must not depend ' +
        'on any other layer or on any library, so it can be tested and reasoned about on its own.',
      severity: 'error',
      from: { path: '^api/src/domain/' },
      to: { pathNot: '^api/src/domain/' },
    },
    {
      name: 'application-only-uses-domain',
      comment:
        'Application services may use the domain and Node built-ins only. No adapters, no http, no npm ' +
        'packages: every database or email access goes through a port (ADR-001, QA-06).',
      severity: 'error',
      from: { path: '^api/src/application/' },
      to: { pathNot: '^api/src/(application|domain)/', dependencyTypesNot: ['core'] },
    },
    {
      name: 'adapters-not-http-or-worker',
      comment: 'Adapters implement ports. They must not know about the web layer or the worker.',
      severity: 'error',
      from: { path: '^api/src/adapters/' },
      to: { path: '^api/src/(http|worker)/' },
    },
    {
      name: 'nobody-imports-http',
      comment: 'The http layer is the outermost layer: only http itself may import it.',
      severity: 'error',
      from: { pathNot: '^api/src/http/' },
      to: { path: '^api/src/http/' },
    },
    {
      name: 'http-does-not-import-worker',
      comment: 'The API and the worker are separate processes (ADR-003); email problems must not reach the API.',
      severity: 'error',
      from: { path: '^api/src/http/' },
      to: { path: '^api/src/worker/' },
    },
    {
      name: 'only-start-files-use-adapters',
      comment:
        'Inside http/ and worker/, only the two start files (startServer.ts, startWorker.ts) may import ' +
        'adapters to wire them in. Routes, middleware and the worker logic only see ports.',
      severity: 'error',
      from: {
        path: '^api/src/(http|worker)/',
        pathNot: '^api/src/(http/startServer|worker/startWorker)[.]ts$',
      },
      to: { path: '^api/src/adapters/' },
    },
    {
      name: 'no-circular',
      comment: 'Import cycles make layers impossible to reason about separately.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-unresolvable',
      comment: 'Every import must point to a file or package that exists.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    // npm packages must stay in the graph (not followed), otherwise "domain imports pg" would go unnoticed.
    includeOnly: '^(api/src/|node_modules/)',
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: { extensions: ['.ts', '.js'] },
  },
};
