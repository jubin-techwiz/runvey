import { readFileSync } from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import express, { type Express, Router } from 'express';
import type { DestinationStream } from 'pino';
import { pinoHttp } from 'pino-http';
import { AiActionService } from './ai/actions.ts';
import { ChatService } from './ai/chat.ts';
import { FakeProvider, loadFakeAnswers } from './ai/providers/fake.ts';
import { AiRunner } from './ai/run-ai.ts';
import { type AlertDeliveryOptions, ScheduleAlerts } from './alerts/alerting.ts';
import { type Mailer, noMailer, smtpMailer } from './alerts/mailer.ts';
import { PreviewRunner } from './api-draft/preview-run.ts';
import { tokenAuth } from './auth/api-tokens.ts';
import { type AuditSink, logAuditSink } from './auth/audit.ts';
import { LoginThrottle } from './auth/login-throttle.ts';
import { authenticate, originCheck } from './auth/middleware.ts';
import { authorize, type Level } from './auth/permissions.ts';
import { SessionService } from './auth/sessions.ts';
import type { SetupCode } from './auth/setup.ts';
import type { BlobStore } from './blobs/blob-store.ts';
import { FsBlobStore } from './blobs/fs-blob-store.ts';
import { BrowserPool } from './browser/browser-pool.ts';
import { NetworkCaptures } from './browser/network-captures.ts';
import { RunSessions } from './browser/run-sessions.ts';
import type { ScreenshotSink } from './browser/screenshot-sink.ts';
import { ScreenshotStore } from './browser/screenshot-store.ts';
import { CiService } from './ci/ci-service.ts';
import {
  browserSettingsFrom,
  type Env,
  netPolicyFrom,
  runSettingsFrom,
  smtpSettingsFrom,
} from './config/env.ts';
import type { DbHandle } from './db/client.ts';
import { HttpError } from './errors.ts';
import { RequestRunner } from './execution/request-runner.ts';
import { RunEventHub } from './execution/run-events.ts';
import { RunService } from './execution/run-service.ts';
import { type ScheduledRunFinished, Scheduler } from './execution/scheduler.ts';
import { HelpAskService } from './help/help-ask.ts';
import { helpDir, loadHelp } from './help/help-content.ts';
import { HelpSearch } from './help/help-search.ts';
import { loadWhatsNew } from './help/whats-new.ts';
import { attachLiveSockets } from './live/live-socket.ts';
import { RunLiveViews, runLiveSource } from './live/run-live-view.ts';
import { createLogger } from './logger.ts';
import { apiNotFound, errorHandler } from './middleware/error-handler.ts';
import { securityHeaders } from './middleware/security-headers.ts';
import { type RecorderOptions, RecorderService } from './recorder/recorder-service.ts';
import { recordingLiveSource } from './recorder/recording-live-view.ts';
import { SessionRepository } from './repositories/session-repository.ts';
import { WorkspaceDirectory } from './repositories/workspace-directory.ts';
import { aiActionsRouter } from './routes/ai-actions.ts';
import { aiInstanceRouter } from './routes/ai-instance.ts';
import { aiWorkspaceRouter } from './routes/ai-workspace.ts';
import { alertChannelsRouter } from './routes/alert-channels.ts';
import { apiDraftsRouter } from './routes/api-drafts.ts';
import { apiTokensRouter } from './routes/api-tokens.ts';
import { authRouter } from './routes/auth.ts';
import { catalogRouter } from './routes/catalog.ts';
import { ciRouter } from './routes/ci.ts';
import { environmentsRouter } from './routes/environments.ts';
import { healthRouter } from './routes/health.ts';
import { helpRouter } from './routes/help.ts';
import { homeRouter } from './routes/home.ts';
import { importsRouter } from './routes/imports.ts';
import { openApiRouter } from './routes/openapi.ts';
import { readyRouter } from './routes/ready.ts';
import { recordingsRouter } from './routes/recordings.ts';
import { requestFilesRouter } from './routes/request-files.ts';
import { type LiveEventOptions, runsRouter } from './routes/runs.ts';
import { schedulesRouter } from './routes/schedules.ts';
import { screenshotsRouter } from './routes/screenshots.ts';
import { testsRouter } from './routes/tests.ts';
import { toolsRouter } from './routes/tools.ts';
import { tryRouter } from './routes/try.ts';
import { workspacesRouter } from './routes/workspaces.ts';
import type { Keyring } from './security/encryption.ts';
import { createGuardedFetch } from './security/guarded-fetch.ts';
import { createNetGuard } from './security/net-guard.ts';
import { AiSettingsService } from './services/ai-settings-service.ts';
import { EnvironmentService } from './services/environment-service.ts';
import { RequestFileService } from './services/request-file-service.ts';
import { TestLibraryService } from './services/test-library-service.ts';
import { RateWindow } from './util/rate-window.ts';
import { serveWeb } from './web/serve-web.ts';

// The routes mounted with a larger body parser after authorization (prefixes, as Express matches).
const LARGE_BODY_PATH =
  /^\/api\/(imports|try|test-cases|workflows|request-files|tools\/pdf|sources\/[^/]+\/reimport\/preview)(\/|$)/i;

export type CreateAppOptions = {
  // The server's Chromium; one is made (and started only when needed) when omitted.
  browserPool?: BrowserPool;
  // Where browser steps' screenshots go: the blob store unless a test passes its own.
  screenshots?: ScreenshotSink;
  // Files kept outside the database; a directory under RUNVEY_DATA_DIR when omitted.
  blobs?: BlobStore;
  // Smaller screenshot limits, for tests.
  screenshotLimits?: { perStep?: number; perRun?: number };
  // The runs' live views; tests pass one that watches its CDP traffic.
  liveViews?: RunLiveViews;
  // The recorder's clock and limits, for tests.
  recorder?: RecorderOptions;
  db: DbHandle;
  // Encrypts stored secrets (see security/encryption.ts): the configured key, from initEncryption.
  keyring: Keyring;
  // The first-run setup code, while the instance has no accounts (see auth/setup.ts).
  setupCode?: SetupCode;
  // Where security events go; the server log when omitted.
  audit?: AuditSink;
  // Shared with the session sweep in index.ts; created here when omitted.
  sessions?: SessionService;
  version?: string;
  startedAt?: number;
  // Mounts extra routes on the /api router before the API 404 and error handlers.
  extend?: (api: Router) => void;
  // The permission levels of the routes `extend` adds (see auth/permissions.ts). Unlisted routes need
  // instance admin.
  extraRouteLevels?: Record<string, Level>;
  // Live run events: how long a finished run's events stay replayable, and the stream timers.
  liveEvents?: LiveEventOptions & { keepMs?: number };
  // Where logs go; standard output when omitted. Tests pass a collector.
  logDestination?: DestinationStream;
  // The scheduler's clock; tests pass a fake one.
  clock?: () => Date;
  // Where email alerts go; SMTP from the RUNVEY_SMTP_* settings when omitted (none without a host).
  mailer?: Mailer;
  // Shorter webhook timeouts and retry waits, for tests.
  alertDelivery?: AlertDeliveryOptions;
  // CI's retention, smaller in tests (CI_KEEP_RUNS otherwise).
  ciRetention?: { keepRuns: number };
  // Called after a scheduled run is recorded on its schedule (tests watch it).
  onScheduledRunFinished?: ScheduledRunFinished;
  // The scripted AI provider used when RUNVEY_AI_FAKE=1; a fresh one when omitted.
  aiFake?: FakeProvider;
  // The help articles folder; apps/server/help (the shipped one) when omitted. Tests pass fixtures.
  helpDir?: string;
};

function packageVersion(): string {
  const pkg: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  return typeof pkg === 'object' &&
    pkg !== null &&
    'version' in pkg &&
    typeof pkg.version === 'string'
    ? pkg.version
    : '0.0.0';
}

export function sessionServiceFor(env: Env, db: DbHandle): SessionService {
  return new SessionService(new SessionRepository(db.db), {
    idleMs: env.RUNVEY_SESSION_IDLE_MINUTES * 60_000,
    maxMs: env.RUNVEY_SESSION_MAX_DAYS * 86_400_000,
  });
}

export function createApp(env: Env, opts: CreateAppOptions): Express {
  const version = opts.version ?? packageVersion();
  const startedAt = opts.startedAt ?? Date.now();
  const logger = createLogger(env, opts.logDestination);

  const sessions = opts.sessions ?? sessionServiceFor(env, opts.db);
  const audit = opts.audit ?? logAuditSink(logger);
  const guard = createNetGuard(netPolicyFrom(env));
  const smtp = smtpSettingsFrom(env);
  const mailer = opts.mailer ?? (smtp ? smtpMailer(smtp) : noMailer);
  const browser = browserSettingsFrom(env);
  const browserPool =
    opts.browserPool ?? new BrowserPool({ guard, sandbox: browser.sandbox, logger });
  const browserSessions = new RunSessions(browserPool, { max: browser.maxSessions });
  const blobs = opts.blobs ?? new FsBlobStore(path.join(env.RUNVEY_DATA_DIR, 'blobs'));
  const requestFiles = new RequestFileService(opts.db.db, blobs, {
    maxBytes: env.RUNVEY_MAX_REQUEST_FILE_MB * 1024 * 1024,
  });
  const screenshotStore = new ScreenshotStore({
    blobs,
    db: opts.db.db,
    logger,
    ...(opts.screenshotLimits?.perRun ? { perRun: opts.screenshotLimits.perRun } : {}),
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.RUNVEY_TRUST_PROXY);
  app.use(securityHeaders);
  // Every body up to 1 MB, except the routes allowed larger ones: those are read only once the
  // caller is signed in and allowed (below), so nobody can make Runvey parse 32 MB anonymously.
  const smallJson = express.json({ limit: '1mb' });
  app.use((req, res, next) =>
    LARGE_BODY_PATH.test(req.path) ? next() : smallJson(req, res, next),
  );
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = req.headers['x-request-id'];
        const reqId = typeof id === 'string' && id.length <= 128 ? id : crypto.randomUUID();
        res.setHeader('X-Request-Id', reqId);
        return reqId;
      },
    }),
  );

  const trustedOrigins = env.RUNVEY_PUBLIC_URL ? [env.RUNVEY_PUBLIC_URL] : [];
  const liveViews = opts.liveViews ?? new RunLiveViews();
  const api = Router();
  api.use(originCheck(trustedOrigins));
  api.use(healthRouter({ version, startedAt }));
  api.use(readyRouter({ db: opts.db, browsers: browserPool }));
  api.use(openApiRouter({ version }));
  api.use(authenticate(sessions));
  // Bearer tokens, on /api/ci only; the scheduler's clock decides expiry (tests pass a fake one).
  api.use(tokenAuth({ db: opts.db.db, ...(opts.clock ? { now: opts.clock } : {}) }));
  const directory = new WorkspaceDirectory(opts.db.db);
  api.use(
    authorize({
      directory,
      apiRouter: api,
      ...(opts.extraRouteLevels ? { extraLevels: opts.extraRouteLevels } : {}),
    }),
  );
  // Pasted definitions (import, re-import) may be up to 30 MB (MAX_SPEC_BYTES) plus JSON escaping.
  api.use(['/imports', '/sources/:id/reimport/preview'], express.json({ limit: '32mb' }));
  // A Try request body may be up to 10 MB.
  api.use('/try', express.json({ limit: '11mb' }));
  // A test case's request body may be up to 10 MB; a workflow holds several requests.
  api.use('/test-cases', express.json({ limit: '11mb' }));
  api.use('/workflows', express.json({ limit: '32mb' }));
  // A PDF source may be up to 2 MB (PDF_MAX_BYTES) plus JSON escaping.
  api.use('/tools/pdf', express.json({ limit: '2.5mb' }));
  api.use(
    authRouter({
      db: opts.db.db,
      env,
      sessions,
      throttle: new LoginThrottle(),
      audit,
      setupCode: opts.setupCode,
    }),
  );
  api.use(workspacesRouter({ db: opts.db.db, env, audit }));
  api.use(environmentsRouter({ db: opts.db.db, keyring: opts.keyring, audit }));
  api.use(importsRouter({ db: opts.db.db, keyring: opts.keyring, guard, audit }));
  api.use(catalogRouter({ db: opts.db.db, keyring: opts.keyring, guard, audit }));
  api.use(tryRouter({ db: opts.db.db, keyring: opts.keyring, guard, audit, files: requestFiles }));
  const library = new TestLibraryService(opts.db.db, opts.keyring, {
    workflowVersions: env.RUNVEY_WORKFLOW_VERSIONS,
  });
  api.use(testsRouter({ db: opts.db.db, keyring: opts.keyring, library }));
  api.use(requestFilesRouter({ files: requestFiles }));
  const hub = new RunEventHub(
    opts.liveEvents?.keepMs !== undefined ? { keepMs: opts.liveEvents.keepMs } : {},
  );
  const environments = new EnvironmentService(opts.db.db, opts.keyring, audit);
  const clock = opts.clock ?? (() => new Date());
  // Bound below: the scheduler needs the run service, which reports finished runs to it.
  let scheduler: Scheduler | undefined;
  let ci: CiService | undefined;
  const runs = new RunService({
    onFinished: (run) => {
      scheduler?.runFinished(run);
      ci?.runFinished(run);
    },
    db: opts.db.db,
    keyring: opts.keyring,
    guard,
    environments,
    settings: runSettingsFrom(env),
    events: hub,
    browsers: browserSessions,
    screenshots: opts.screenshots ?? screenshotStore,
    ...(opts.screenshotLimits?.perStep
      ? { screenshotsPerStep: opts.screenshotLimits.perStep }
      : {}),
    browserTimeoutMs: browser.timeoutMs,
    live: liveViews,
    captures: new NetworkCaptures(),
    files: requestFiles,
    logger,
  });
  const alerts = new ScheduleAlerts({
    db: opts.db.db,
    keyring: opts.keyring,
    netGuard: guard,
    mailer,
    publicUrl: env.RUNVEY_PUBLIC_URL,
    now: clock,
    logger,
    ...(opts.alertDelivery ? { delivery: opts.alertDelivery } : {}),
  });
  scheduler = new Scheduler({
    db: opts.db.db,
    runs,
    now: clock,
    tickSeconds: env.RUNVEY_SCHEDULER_TICK_SECONDS,
    missedAfterSeconds: env.RUNVEY_SCHEDULE_MISSED_AFTER_SECONDS,
    logger,
    onRunFinished: async (schedule, run, failuresBefore) => {
      await alerts.runFinished(schedule, run, failuresBefore);
      await opts.onScheduledRunFinished?.(schedule, run, failuresBefore);
    },
  });
  ci = new CiService({
    db: opts.db.db,
    keyring: opts.keyring,
    runs,
    hub,
    logger,
    ...(opts.ciRetention ? { keepRuns: opts.ciRetention.keepRuns } : {}),
  });
  api.use(ciRouter({ ci, publicUrl: env.RUNVEY_PUBLIC_URL }));
  api.use(
    runsRouter({ runs, hub, directory, ...(opts.liveEvents ? { live: opts.liveEvents } : {}) }),
  );
  api.use(screenshotsRouter({ screenshots: screenshotStore }));
  const recorder = new RecorderService(
    {
      pool: browserPool,
      environmentExists: (id) =>
        environments.get(id).then(
          () => true,
          (err: unknown) => {
            if (err instanceof HttpError && err.status === 404) return false;
            throw err;
          },
        ),
      logger,
    },
    opts.recorder,
  );
  api.use(recordingsRouter({ recorder, directory, environments }));
  api.use(
    apiDraftsRouter({
      runs,
      library,
      recorder,
      preview: new PreviewRunner({
        runner: new RequestRunner({
          db: opts.db.db,
          keyring: opts.keyring,
          guard,
          files: requestFiles,
        }),
        environments,
      }),
    }),
  );
  api.use(schedulesRouter({ db: opts.db.db, keyring: opts.keyring, audit, scheduler, now: clock }));
  api.use(
    alertChannelsRouter({
      db: opts.db.db,
      keyring: opts.keyring,
      audit,
      netGuard: guard,
      mailer,
      now: clock,
    }),
  );
  api.use(apiTokensRouter({ db: opts.db.db, audit, now: clock }));
  const aiFake = env.RUNVEY_AI_FAKE
    ? (opts.aiFake ??
      new FakeProvider(env.RUNVEY_AI_FAKE_SCRIPT ? loadFakeAnswers(env.RUNVEY_AI_FAKE_SCRIPT) : {}))
    : undefined;
  const aiSettings = new AiSettingsService({
    db: opts.db.db,
    keyring: opts.keyring,
    fetch: createGuardedFetch(guard),
    audit,
    now: clock,
    ...(aiFake ? { fake: aiFake } : {}),
  });
  api.use(aiInstanceRouter({ ai: aiSettings, directory, logger }));
  const aiRunner = new AiRunner({ db: opts.db.db, keyring: opts.keyring, settings: aiSettings });
  const help = loadHelp(opts.helpDir ?? helpDir());
  for (const problem of help.problems) logger.warn({ problem }, 'Help article problem');
  const helpSearch = new HelpSearch(help.sections);
  api.use(
    aiWorkspaceRouter({
      logger,
      ai: aiSettings,
      chat: new ChatService({ db: opts.db.db, runner: aiRunner }),
      helpAsk: new HelpAskService({
        runner: aiRunner,
        search: helpSearch,
        library: help,
        version,
        limiter: new RateWindow({ max: 20, windowMs: 15 * 60_000 }),
      }),
    }),
  );
  api.use(
    aiActionsRouter({
      logger,
      actions: new AiActionService({
        db: opts.db.db,
        keyring: opts.keyring,
        recorder,
        runner: aiRunner,
      }),
    }),
  );
  api.use(homeRouter({ db: opts.db.db }));
  api.use(
    toolsRouter({
      logger,
      runner: aiRunner,
      sessions: browserSessions,
      pdfLimiter: new RateWindow({ max: 10, windowMs: 60_000 }),
    }),
  );
  api.use(helpRouter({ library: help, search: helpSearch, whatsNew: loadWhatsNew() }));
  opts.extend?.(api);
  api.use(apiNotFound);
  app.use('/api', api);
  // Started by index.ts when RUNVEY_SCHEDULER is on; tests drive its tick themselves.
  app.locals.scheduler = scheduler;
  app.locals.alerts = alerts;
  app.locals.runs = runs;
  // The AI gate and, with RUNVEY_AI_FAKE=1, the fake provider tests script.
  app.locals.aiSettings = aiSettings;
  app.locals.aiFake = aiFake;
  // The API router, for the test that every route is in the permission table.
  app.locals.apiRouter = api;
  // Uploaded request files; index.ts sweeps the unreferenced ones.
  app.locals.requestFiles = requestFiles;
  // The live run events, for the tests that streams let go of them.
  app.locals.runEventHub = hub;
  // Closed on shutdown (index.ts), the recorder first.
  app.locals.browserPool = browserPool;
  app.locals.recorder = recorder;
  // The runs' browser contexts, for the tests that they close.
  app.locals.browserSessions = browserSessions;
  // Live views are WebSockets, which Express never sees: index.ts attaches them to its server.
  app.locals.attachLiveSockets = (server: http.Server) =>
    attachLiveSockets(server, {
      sessions,
      trustedOrigins,
      workspaces: directory,
      runs: runLiveSource(runs, liveViews),
      recordings: recordingLiveSource(recorder),
      logger,
    });

  if (env.SERVE_WEB) app.use(serveWeb(env.WEB_DIST_DIR));
  app.use((_req, res) => {
    res.status(404).type('text/plain').send('Not found');
  });
  app.use(errorHandler);
  return app;
}
