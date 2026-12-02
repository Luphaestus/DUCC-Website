/**
 * server.ts
 * 
 * Main application entry point. Configures Fastify, MySQL, security, sessions, and API routes.
 */

import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import fs from 'fs';
import crypto from 'crypto';
import Fastify, { FastifyInstance, FastifyRequest, FastifyReply, FastifyError } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyFormbody from '@fastify/formbody';
import fastifyMultipart from '@fastify/multipart';
import fastifyCookie from '@fastify/cookie';
import fastifySession from '@fastify/session';
import fastifyPassport from '@fastify/passport';
import fastifyRateLimit from '@fastify/rate-limit';
import middie from '@fastify/middie';
import colors from 'ansi-colors';

import { connect, DatabaseWrapper } from './db/db.js';
import { ensureSchema } from './db/init/tables.js';
import MySQLStore from './misc/SessionStore.js';
import Globals from './misc/globals.js';
import Logger from './misc/Logger.js';
import config from './config.js';

import { EmailManager } from './emails/EmailManager.js';
import { installDebugPreviewAuthHook } from './misc/debugPreviewAuth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '3000');

/** Catch and log unhandled promise rejections for debugging. */
process.on('unhandledRejection', (reason, promise) => {
  Logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

const isDev = process.env.NODE_ENV === 'dev' || process.env.NODE_ENV === 'development';
const isProd = process.env.NODE_ENV === 'prod' || process.env.NODE_ENV === 'production';

if (isProd && !config.session.secret) {
  Logger.error(colors.red('FATAL: SESSION_SECRET must be defined in production environment.'));
  process.exit(1);
}

const fastify = Fastify({
  logger: false, // We use our own Logger
  pluginTimeout: 60000,
  trustProxy: true,
});

fastify.setErrorHandler((error: FastifyError, request, reply) => {
  const statusCode = Number(error?.statusCode) || 500;
  Logger.error(`[HTTP ${statusCode}] ${request.method} ${request.url}`, error);

  if (statusCode >= 500) {
    return reply.status(500).send({ message: 'Internal server error.' });
  }

  return reply.status(statusCode).send({ message: error.message || 'Request failed.' });
});

/** Decorate request with DB */
let db: DatabaseWrapper;

/** Bootstraps server: connects DB, registers routes, starts listening. */
const startServer = async () => {
  try {
    const db = await connect(config.mysql);
    await ensureSchema(db);

    const env = process.env.NODE_ENV || 'development';
    const shouldWipe = process.argv.includes('--seed') || process.argv.includes('--reseed') || process.argv.includes('-f') || process.argv.includes('f');

    const MetricsManager = (await import('./misc/MetricsManager.js')).default;
    MetricsManager.init(db);

    if (shouldWipe) {
      Logger.info(`Connected to the MySQL database at ${config.mysql.host}.`);
    }

    // Register plugins
    await fastify.register(middie);
    await fastify.register(fastifyFormbody);
    await fastify.register(fastifyMultipart, {
      limits: {
        fileSize: 11 * 1024 * 1024, // Preserve the largest imported PDF while bounding concurrent upload memory.
      }
    });
    await fastify.register(fastifyCookie);

    const sessionStore = new MySQLStore(db);
    // Periodically clean up expired sessions (every hour)
    setInterval(() => sessionStore.clearExpiredSessions().catch(() => { }), 3600000);

    await fastify.register(fastifySession, {
      secret: config.session.secret,
      cookieName: config.session.cookieName,
      saveUninitialized: false,
      store: sessionStore,
      cookie: {
        secure: isProd ? 'auto' : false, // Use 'auto' to allow HTTP and HTTPS
        httpOnly: true,
        maxAge: 1000 * 60 * 60 * 24
      }
    });

    await fastify.register(fastifyPassport.initialize());
    await fastify.register(fastifyPassport.secureSession());

    /** Static file serving - Register BEFORE routes so reply.sendFile is available */
    await fastify.register(fastifyStatic, {
      root: [path.join(__dirname, '..', 'dist'), path.join(__dirname, '..', 'public')],
      prefix: '/',
      wildcard: false,
      setHeaders: (res, filePath) => {
        if (isDev) {
          // Disable caching entirely in development for all files
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
          res.setHeader('Pragma', 'no-cache');
          res.setHeader('Expires', '0');
        } else {
          // In production, cache based on file type
          if (filePath.match(/\.(js|css)$/i)) {
            // JS and CSS are no longer hashed, so use a shorter cache and no 'immutable'
            res.setHeader('Cache-Control', 'public, max-age=3600, must-revalidate');
          } else if (filePath.match(/\.(jpg|jpeg|png|gif|svg|ico|webp|woff2?|ttf|otf)$/i)) {
            // Images and fonts usually change less often
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('index.html')) {
            // Never cache index.html so updates are immediate
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
          }
        }
      }
    });

    fastify.decorateRequest('db', null);
    fastify.addHook('preHandler', async (request) => {
      (request as any).db = db;
    });
    installDebugPreviewAuthHook(fastify, db);

    /** Rate Limiting */
    if (!isDev) {
      await fastify.register(fastifyRateLimit, {
        global: true,
        max: 50000,
        timeWindow: '15m',
        addHeaders: {
          'x-ratelimit-limit': true,
          'x-ratelimit-remaining': true,
          'x-ratelimit-reset': true,
          'retry-after': true
        }
      });
    }

    /** Security Headers & CSP */
    fastify.addHook('onSend', async (request, reply, payload) => {
      if (payload === null || payload === undefined || (request.url.startsWith('/api/files/') && request.url.endsWith('/download'))) {
        return payload;
      }

      let csp = "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; img-src 'self' data: blob:; font-src 'self' https://fonts.scalar.com https://fonts.gstatic.com; frame-src 'self' https://www.google.com; connect-src 'self' blob: https://proxy.scalar.com https://api.scalar.com https://fonts.googleapis.com https://fonts.gstatic.com https://cdnjs.cloudflare.com https://unpkg.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';";

      if (isDev) {
        csp = csp.replace("script-src 'self'", "script-src 'self' http://localhost:35729 http://localhost:3000");
        csp = csp.replace("connect-src 'self'", "connect-src 'self' ws://localhost:35729 http://localhost:3000");
      }

      reply.header("Content-Security-Policy", csp);
      reply.header("X-Frame-Options", "DENY");
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
      reply.header("X-Powered-By", "");

      // Inject LiveReload script in development if it's an HTML response
      if (isDev && typeof payload === 'string' && reply.getHeader('content-type')?.toString().includes('text/html')) {
        if (payload.includes('</body>')) {
          return payload.replace('</body>', '<script src="//localhost:35729/livereload.js?snipver=1" async="" defer=""></script></body>');
        }
      }

      return payload;
    });

    /** Configure LiveReload for faster frontend development in dev mode. */
    if (isDev && !process.env.DOCKER) {
      try {
        const livereload = (await import('livereload')).default;

        const liveReloadServer = livereload.createServer({
          host: 'localhost',
          port: 35729,
          debug: false,
          delay: 500
        });

        const watchDirs = [
          path.join(__dirname, '..', 'public'),
          path.join(__dirname, '..', 'dist')
        ];
        liveReloadServer.watch(watchDirs);

        Logger.info(`LiveReload server started, watching: ${watchDirs.join(', ')}`);
      } catch (e: any) {
        Logger.warn('LiveReload not available.');
      }
    }

    /** CSRF Protection (Modern Double Submit Cookie Implementation) */
    if (isProd) {
      fastify.addHook('preHandler', async (request, reply) => {
        let token = (request.session as any).get('csrfToken');
        if (!token) {
          token = crypto.randomBytes(32).toString('hex');
          (request.session as any).set('csrfToken', token);
        }

        // Only set the cookie if it's missing or different to avoid constant rotation
        const existingToken = request.cookies['XSRF-TOKEN'];
        if (existingToken !== token) {
          reply.setCookie('XSRF-TOKEN', token, {
            httpOnly: false,
            sameSite: 'lax',
            secure: 'auto',
            path: '/'
          });
        }

        const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
        if (!safeMethods.includes(request.method)) {
          const headerToken = request.headers['x-csrf-token'];
          if (!token || !headerToken || headerToken !== token) {
            Logger.warn(`[CSRF] Failure on ${request.method} ${request.url}. Header: ${headerToken ? 'present' : 'missing'}, Session Token: ${token ? 'present' : 'missing'}`);
            return reply.status(403).send({ message: 'Invalid or missing CSRF token' });
          }
        }
      });
    }

    new Globals();

    // Initialize Email Manager
    const emailManager = EmailManager.getInstance();
    if (config.email.brevoApiKey && config.email.fromEmail) {
      const { BrevoProvider } = await import('./emails/providers/BrevoProvider.js');
      emailManager.setProvider(new BrevoProvider(
          config.email.brevoApiKey,
          config.email.fromEmail,
          config.email.fromName
      ));
    } else if(config.email.clientId && config.email.clientSecret && config.email.refreshToken && config.email.user) {
      const { GmailAPIProvider } = await import('./emails/providers/GmailAPIProvider.js');
      emailManager.setProvider(new GmailAPIProvider(
        config.email.user,
        config.email.clientId,
        config.email.clientSecret,
        config.email.refreshToken
      ));
      Logger.info('Email system initialized with Gmail API provider (HTTPS/443).');
    } else if (config.email.user && config.email.pass) {
      const { GmailProvider } = await import('./emails/providers/GmailProvider.js');
      emailManager.setProvider(new GmailProvider(config.email.user, config.email.pass));
      Logger.info('Email system initialized with Gmail SMTP provider.');
    } else {
      Logger.warn('Email system initialized without a provider (Email credentials missing).');
    }

    fastify.get('/api/health', async (request, reply) => {
      return { ok: true };
    });

    fastify.get('/manifest.json', async (request, reply) => {
      const globals = new Globals();
      const clubLogo = globals.get('ClubLogo')?.data || '/images/misc/ducc.png';

      // Better type detection: ignore query parameters
      const logoPath = clubLogo.split('?')[0].toLowerCase();
      const isSvg = logoPath.endsWith('.svg');
      const logoType = isSvg ? "image/svg+xml" : "image/png";

      const manifest = {
        "name": "Durham University Canoe Club",
        "short_name": "DUCC",
        "start_url": "/",
        "display": "standalone",
        "background_color": "#11001c",
        "theme_color": "#6c5ce7",
        "description": "Paddle, Compete, Explore. The official app for DUCC.",
        "icons": [
          {
            "src": clubLogo,
            "sizes": "any",
            "type": logoType,
            "purpose": "any"
          },
          {
            "src": clubLogo,
            "sizes": "any",
            "type": logoType,
            "purpose": "maskable"
          },
          {
            "src": "/favicon.ico",
            "sizes": "32x32 16x16",
            "type": "image/x-icon"
          }
        ]
      };

      return reply.type('application/json').send(manifest);
    });

    fastify.get('/api/updates', async (request: any, reply: FastifyReply) => {
      reply.hijack();
      reply.raw.setHeader('Content-Type', 'text/event-stream');
      reply.raw.setHeader('Cache-Control', 'no-cache');
      reply.raw.setHeader('Connection', 'keep-alive');
      reply.raw.flushHeaders?.();

      const EventHub = (await import('./misc/EventHub.js')).default;
      const sessionId = request.session?.sessionId || request.cookies?.[config.session.cookieName];
      EventHub.addClient(reply.raw as any, request.user?.id, sessionId);

      reply.raw.write(': connected\n\n');

      const heartbeat = setInterval(() => {
        reply.raw.write(': heartbeat\n\n');
      }, 30000);

      request.raw.on('close', () => {
        clearInterval(heartbeat);
      });
    });

    const Auth = (await import('./api/AuthAPI.js')).default;
    const auth = new Auth(fastify, db, fastifyPassport);
    auth.registerRoutes();

    const apiModules = [
      './api/CollegesAPI.js',
      './api/ExecAPI.js',
      './api/ExpensesAPI.js',
      './api/FilesAPI.js',
      './api/GlobalsAPI.js',
      './api/NotificationsAPI.js',
      './api/QuotesAPI.js',
      './api/SlidesAPI.js',
      './api/TagsAPI.js',
      './api/FormsAPI.js',
      './api/ElectionAPI.js',
      './api/admin/AdminEventsAPI.js',
      './api/admin/DebugScenarioAPI.js',
      './api/admin/AdminExpensesAPI.js',
      './api/admin/AdminQuotesAPI.js',
      './api/admin/AdminRolesAPI.js',
      './api/admin/AdminStatsAPI.js',
      './api/admin/AdminTransactionsAPI.js',
      './api/admin/AdminUsersAPI.js',
      './api/admin/EmailsAPI.js',
      './api/admin/InvitationsAPI.js',
      './api/admin/KeysAPI.js',
      './api/events/AttendanceAPI.js',
      './api/events/CalendarAPI.js',
      './api/events/EventsAPI.js',
      './api/events/WaitlistAPI.js',
      './api/users/EmailsAPI.js',
      './api/users/SwimsAPI.js',
      './api/users/UserAPI.js'
    ];

    for (const modulePath of apiModules) {
      const ApiClass = (await import(modulePath)).default;
      const apiInstance = new ApiClass(fastify, db, fastifyPassport);
      apiInstance.registerRoutes();
    }

    /** Catch-all route for SPA. */
    fastify.setNotFoundHandler(async (request, reply) => {
      if (request.url.startsWith('/api')) {
        return reply.status(404).send({ message: 'Not Found' });
      }

      // Try to serve static file if it looks like one (has an extension)
      const pathname = decodeURIComponent(request.url.split('?')[0]);
      if (pathname.includes('.') && pathname.length > 1) {
        try {
          return await reply.sendFile(pathname.startsWith('/') ? pathname.slice(1) : pathname);
        } catch (e) {
          return reply.status(404).send({ message: 'Not Found' });
        }
      }

      if (isDev) {
        reply.header('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        reply.header('Pragma', 'no-cache');
        reply.header('Expires', '0');
      }

      const distIndex = path.join(__dirname, '..', 'dist', 'index.html');

      // In development, wait for the file to exist (Vite might be rebuilding)
      if (isDev && !fs.existsSync(distIndex)) {
        Logger.info(`Waiting for index.html to be built...`);
        for (let i = 0; i < 30; i++) { // Wait up to 3 seconds
          if (fs.existsSync(distIndex)) break;
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      }

      if (fs.existsSync(distIndex)) {
        const globals = new Globals();
        const clubLogo = globals.get('ClubLogo')?.data || '/images/misc/ducc.png';

        // Read index.html and inject the club logo
        let html = fs.readFileSync(distIndex, 'utf8');
        html = html.replace(
          '<link rel="apple-touch-icon" href="/images/misc/ducc.png">',
          `<link rel="apple-touch-icon" href="${clubLogo}">`
        );

        return reply.status(200).type('text/html').send(html);
      } else {
        if (isDev) {
          Logger.warn(`SPA fallback: index.html not found in dist after waiting. URL: ${request.url}`);
          return reply.status(404).type('text/html').send('<h1>404 - Client not built</h1><p>Vite might still be building the client. Please wait and reload.</p>');
        }
        return reply.status(404).send({ message: 'Not Found' });
      }
    });

    if (process.env.NODE_ENV !== 'test') {
      const listenPort = PORT;
      // Bind to loopback by default when a reverse proxy fronts the app, so the
      // Node process is never directly reachable from the LAN or the internet.
      const listenHost = process.env.HOST || '0.0.0.0';
      Logger.info(`Fastify attempting to listen on ${listenHost}:${listenPort}`);
      const address = await fastify.listen({ port: listenPort, host: listenHost });
      Logger.info(`Server is running on ${address}`);
    }

    return { fastify, db };
  } catch (err: any) {
    Logger.error(err.message);
    throw err;
  }
};

const serverReady = startServer();

serverReady.then(async ({ db }) => {
  // Start background jobs
  const { EventReminderJob } = await import('./misc/EventReminderJob.js');
  const reminderJob = new EventReminderJob(db);
  reminderJob.start();

  const { WaitlistOfferJob } = await import('./misc/WaitlistOfferJob.js');
  const waitlistOfferJob = new WaitlistOfferJob(db);
  waitlistOfferJob.start();

  const { DebugScenarioCleanupJob } = await import('./misc/DebugScenarioCleanupJob.js');
  const debugScenarioCleanupJob = new DebugScenarioCleanupJob(db);
  debugScenarioCleanupJob.start();

  if (process.env.ENABLE_SIMULATOR === 'true') {
    const { ActivitySimulator } = await import('./misc/ActivitySimulator.js');
    const simulator = new ActivitySimulator(db);
    simulator.start();
  }
}).catch(() => {
  // Errors are handled and logged inside startServer
});

export { fastify as app, serverReady };
