<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

### E2E database

The HTTP e2e suite requires `E2E_DATABASE_URL` to point to a dedicated
PostgreSQL database whose name contains `test` or `e2e`. It never falls back to
the normal `DATABASE_URL`, does not reset the database, and always mocks Redis.
Paymob is mocked by default. To create a real Paymob sandbox intention, set
`E2E_PAYMOB_MODE` to `sandbox` and provide sandbox credentials through local
environment variables. This creates a checkout intent only; it does not
complete checkout or charge a card.

```powershell
$env:E2E_DATABASE_URL = "postgresql://user:password@localhost:5432/events_e2e"
$env:DATABASE_URL = $env:E2E_DATABASE_URL
$env:E2E_PAYMOB_MODE = "sandbox"
$env:E2E_PAYMOB_SECRET_KEY = "<Paymob sandbox secret key>"
$env:E2E_PAYMOB_PUBLIC_KEY = "<Paymob sandbox public key>"
$env:E2E_PAYMOB_INTEGRATION_ID = "<Paymob sandbox integration ID>"
npx prisma migrate deploy
npm run test:e2e
```

For mocked checkout, omit `E2E_PAYMOB_MODE` and the Paymob credentials. Never
use production Paymob credentials or a production database for this suite. It
removes only the rows created for its uniquely named e2e users.

## Paymob transaction callback

Set `PAYMOB_TRANSACTION_CALLBACK` to the public URL of this app's webhook route,
`https://<your-api-host>/payment/paymob/webhook`, and register that same URL as
the transaction callback in Paymob. The URL must be reachable by Paymob; a
localhost URL will not work for live payments. Paymob sends a POST request to
this route, and the app validates its HMAC using `SECRET_KEY` before updating
the payment and booking. The app does not make an outbound request to the
callback URL.

The app handles incoming Paymob refund webhooks on this route. Refunds must be
initiated through Paymob; after Paymob sends a successful refund webhook, the
app updates the payment, organizer wallet, booking, seats, and tickets.

## Local load testing

The k6 scenario exercises public event listing/details, seat maps and
availability, and reserves one distinct seat per virtual user. Optionally, it
creates one mock checkout intent per user. It defaults to 25 virtual users for
5 minutes. The test creates booking/payment rows, so use a dedicated local test
event with at least one available seat per virtual user and a disposable local
database.

Install [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/). In one
PowerShell terminal, start the local API in development with mock checkout:

```powershell
$env:NODE_ENV = "development"
$env:PAYMOB_MODE = "mock"
npm run start:dev
```

In another terminal, set the load-test environment and run the scenario:

```powershell
$env:BASE_URL = "http://localhost:3000"
$env:EVENT_ID = "<on-sale local test event ID>"
$env:ACCESS_TOKEN = "<access token for a local client account>"
$env:VUS = "25"
$env:DURATION = "5m"
$env:ENABLE_CHECKOUT = "true"
$env:PAYMOB_MODE = "mock"
npm run loadtest
```

Checkout mocking is restricted to development/test environments and does not
contact Paymob. Leave `ENABLE_CHECKOUT` unset to load test browsing and booking
without creating payment intents. Do not point the scenario at production; it
creates real booking records even when checkout is mocked.

## Organizer authentication

Organizer accounts can be created with `POST /auth/organizer/register` or through
Google OAuth at `/auth/organizer/google`. Both flows assign the `EVENT_OWNER`
role on the server. Password login remains shared at `POST /auth/login`.

Google OAuth organizer signup requires `GOOGLE_ORGANIZER_CALLBACK_URL` to point
to `/auth/organizer/google/callback`. Add that URL to the authorized redirect
URIs for the Google OAuth client.

## Event API

- `POST /events` creates an event as a draft for the authenticated event owner.
- `GET /events` lists scheduled/on-sale events; supports `page`, `limit`,
  `search`, `venue`, `category`, `startsAtFrom`, and `startsAtTo`.
- `GET /events/:id` returns a public event.
- `GET /events/manage` and `GET /events/manage/:id` let event owners manage
  their own events; super admins can manage all events.
- `PATCH /events/:id` updates event details or status.
- `PATCH /events/:id/cancel` cancels an event.
- `DELETE /events/:id` deletes an event only when it has no bookings.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

To add it to this project, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It installs `@nestjs/observe`, wires it into `AppModule` and `main.ts`, and writes the app key and secret into `.env`, which every `nest start` script (`start`, `start:dev`, `start:debug`) then loads. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand:

```bash
$ npm install @nestjs/observe
```

Then follow the [setup guide](https://docs.nestjs.com/observability/sdk) - it takes a single import and an app key.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
