# The Initial Testing

The Initial's own A/B testing platform: a self-hosted replacement for Wingify/VWO or Convert for our clients. Results use our own calculator rules.

## What it does

- **Clients**: each client gets its own snippet and set of experiments.
- **Test types**: A/B (CSS/JS changes), split URL (redirect, keeping query string and hash), and A/A (tracking check).
- **Targeting**: URL contains, exact, starts with or regex; all, desktop or mobile; % of traffic in the test; weighted split.
- **Goals**: page visits, clicks on a CSS selector, and custom events with optional revenue (`theInitial.track('purchase', 89.95)`).
- **Snippet**: one synchronous `<script>` in `<head>` (about 6 KB plus the config of the client's tests). It handles sticky, deterministic bucketing in first-party cookies, applies variation CSS before paint, and hides the page for at most 2 seconds to prevent flicker. QA links (`?ti_preview=exp:var`) send no data, and `?ti_disable=1` turns the snippet off for the session.
- **Report**: calculated with The Initial's rules (see below). Bayesian and frequentist views, a device filter, a data-quality panel, a cumulative chart, and result lines in the team deck format.
- **Calculator**: test results, sample size, duration, MDE by week and contribution, the same as the-initial.com/calculator.
- **MCP endpoint + API**: Claude can run the full workflow (see below).

### Statistics: The Initial's rules (`lib/stats.ts`)
- Bayesian: each variation gets a Beta(conversions+1, visitors−conversions+1) posterior, and P(variant > control) comes from Monte Carlo sampling. **≥ 80% = WIN, ≤ 20% = LOSS, in between = FLAT.**
- Frequentist view: two-sided two-proportion z-test at 95% confidence.
- Sample ratio mismatch: chi-square against the planned split, flagged at p < 0.01.
- Runtime under 14 days is flagged, and so are fewer than 100 conversions per variation.
- A/A tests should come out FLAT; a WIN or LOSS on an A/A is flagged as a setup or tracking problem.
- Sample size uses 80% power, two-sided, with Bonferroni correction for more than one variant.

Each visitor is counted once per experiment, and each conversion once per visitor per goal (unique conversions). A conversion only counts if that visitor was bucketed into the same variation.

## Deploy (Vercel + Neon)

1. Push this folder to a GitHub repo.
2. Create a Neon project (neon.tech) and copy the connection string.
3. Import the repo in Vercel and set the environment variables from `.env.example`: `DATABASE_URL`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `API_TOKEN`, and `PUBLIC_URL` once you have a domain.
4. Deploy. The tables are created automatically on the first request.
5. Recommended: put the app on a subdomain such as `test.the-initial.com`. Even better, give each client a first-party subdomain like `ab.client.com` pointed at the app (CNAME). Ad blockers then don't block the snippet, which is one of the main reasons third-party tools lose part of their users.

Expected cost: Vercel Hobby/Pro plus the Neon free or Launch plan. Fine for several clients; the collect endpoint does one small insert per visitor and per conversion.

## Local development

```bash
npm install
npm run dev        # http://localhost:3000, password "admin" when ADMIN_PASSWORD is not set
npm test           # statistics unit tests
```

Without `DATABASE_URL`, an embedded Postgres (PGlite) is created in `./.data`. A demo shop for trying the snippet is at `/demo/index.html?key=<snippet key>`.

## Connect Claude (MCP)

Add a custom connector in Claude:

- URL: `https://YOUR-APP/api/mcp?token=YOUR_API_TOKEN`. If the client supports headers, use `https://YOUR-APP/api/mcp` with `Authorization: Bearer YOUR_API_TOKEN` instead.
- Tools: `list_clients`, `create_client`, `get_snippet`, `list_experiments`, `get_experiment`, `create_experiment`, `update_experiment`, `set_experiment_status`, `get_results`, `plan_test`.

### Workflow with Airtable
Test ideas live in Airtable. With the Airtable connector and this MCP connected, Claude can:

1. Read the test idea (hypothesis, page, screenshots) from the Airtable record.
2. `plan_test`: check that the page has enough traffic.
3. `create_experiment` as a draft, with the variation CSS/JS, the goals, the hypothesis copied word for word, and `ticket` set to the Airtable record URL.
4. Write the experiment ID, dashboard link and QA preview links back to the Airtable record.
5. After QA, `set_experiment_status running`.
6. Later, `get_results` returns the verdict, quality flags and deck-ready result lines, and Claude writes them back to Airtable.

## Results API

`GET /api/v1/experiments/:id/results?device=all|desktop|mobile` with `Authorization: Bearer API_TOKEN` returns the same JSON as `get_results`. Use it for Power BI, Looker Studio or scripts.

## Not in version 1 (next steps)
- Visual point-and-click editor. Variations are CSS/JS for now; Claude writes these through MCP.
- Scheduled start/stop dates, audience targeting beyond URL and device (cookies, UTM, geo), and mutually exclusive test groups.
- Per-client user logins. There is one shared team password for now.
- Revenue statistics (revenue per visitor with a confidence interval). Revenue totals are shown, but the statistics cover conversion rate.
