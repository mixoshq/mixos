# Autonomous extensions: verify, publish and maintain an extension with no one at the keyboard

**Status:** proposed on 22 November 2026, and corrected the same day after a fact-check against
both repositories (see Review notes). Not built. Every owner decision below (D1 to D19) is open,
with a recommendation marked.

**Scope:** the platform and three other repositories:
- **Platform:** a verify script in `scripts/`, `.github/workflows/extensions.yml`, the `_template`
  scaffolds, install's left-out files, the `/mixos` skill and the guides.
- **mixos.org:** trusted publishing, release provenance, the CLI (`packages/cli`) and new docs pages.
- **`mixoshq/actions`:** a new public repository of GitHub composite actions.
- **`mixoshq/skills`:** a new public mirror of the `/mixos` skill.
- **`mixoshq/extension-studio`:** a new public Paperclip company package.

**Builds on:**
- [extension dev instances](20260922_2320-extension-dev-instances.md): extensions live in their own
  repositories, and an extension builds only as a real folder inside an instance.
- [extension lifecycle](20261008_2300-extension-lifecycle.md): installs are checked without
  running and wait in pending; releases are signed.
- [connector contracts](20261020_0728-connector-contracts.md).
- [registryId](20261114_0947-registry-id.md): ids are minted by `npm run new`.

**Paperclip version read:** `paperclipai/paperclip` v2026.1117.0 (18 November 2026). Facts about
Paperclip below were read from that repository and its docs site (docs.paperclip.ing); nothing of
it was run.

## Context

### The goal

The owner wants developers who run [Paperclip](https://github.com/paperclipai/paperclip) to be able
to have a company of AI agents build, verify, publish and maintain MixOS apps and connectors.
Paperclip is an MIT-licensed orchestrator for "companies" of coding agents. The agents should work
with **full autonomy**: they build, check, merge, tag and publish. A person steps in only where
MixOS itself requires one: provider credentials, OAuth consent, and allowing a connector to change
data. This is for every Paperclip user, not only the owner's own setup.

### Paperclip in one paragraph

- **Companies.** A company has agents in an org chart, goals, projects and issues.
- **Picking up work.** An agent picks up an issue with an atomic checkout, works in a per-task git
  worktree of the project's repository, and reports through comments, status, issue documents and
  structured "interactions", which are questions and confirmations for a person or another agent.
- **Waking.** Agents run on heartbeats: a schedule, an assignment, a comment, or an approval.
- **Adapters.** These run Claude Code, Codex, Cursor and others. Skills (`SKILL.md` folders) are
  injected at run time.
- **Governance.** Budgets, approval types, per-issue review and approval stages, and an audit log.
  Agents act for a responsible human, and budgets, secrets and plugin installs are for the human
  "board" only.
- **Routines.** Cron, webhook or API triggers that create issues.
- **Packages.** A company can be exported and imported as a markdown package in the
  "Agent Companies" format (`COMPANY.md`, `agents/*/AGENTS.md`, `projects/*/PROJECT.md`,
  `skills/*/SKILL.md`, `tasks/*/TASK.md`, and a `.paperclip.yaml` sidecar), from a GitHub path at a
  ref.
- **Pushing and publishing.** Paperclip pushes and publishes nothing itself. Agents run `git` and
  `gh` with tokens bound as secrets.

It changes fast: calendar-versioned releases every one to two weeks, with breaking changes. Its
plugin SDK is labelled alpha.

### Why MixOS can afford full autonomy

What an autonomous agent could break is bounded by the platform, not by the agent's judgment:
- **App code is contained by the build.** It reaches no `process` and no raw network, imports only
  an allowlist, and writes migrations only in its own schema
  ([`apps/AGENTS.md`](../../apps/AGENTS.md) invariants 8, 25, 31).
- **Connectors start read-only** on every install until an admin allows changes
  ([`connectors/AGENTS.md`](../../connectors/AGENTS.md) contract rule 5).
- **Installs are checked before anything runs.** A Registry install verifies a signed release and a
  content hash, runs the generator in check mode without importing anything, and holds the
  extension in `.mixos/pending/` until someone chooses Register
  ([security §31](../security-architecture.md#31-installing-from-the-repository)).
- **Publishing can't redirect an install.** mixos.org signs each release over kind, slug, version,
  tag, commit, hash and MixOS floor, and instances check that signature.

So the work is making the pipeline runnable without a person, not making it safe to.

### What stops it today

**G1. An extension can't be verified from its own repository.**
- **It only builds inside an instance.** An extension builds only as a real folder inside a MixOS
  tree. Symlinks fail in the generator and in Turbopack
  ([dev instances](20260922_2320-extension-dev-instances.md), "What was tried first").
- **Nothing checks it from outside one.** `mixos check` checks the manifest, screenshots and paths
  only (mixos-org `packages/cli/src/commands/check.ts`). The extension repositories have no CI.
  Core's `extensions.yml` smoke-tests only apps changed in a core pull request
  (`scripts/ci-extensions.ts` collects `apps/` paths only).
- **A shared instance breaks under parallel agents.**
  - Every full generator run takes the checkout's `.mixos/lock`.
  - A schema error in any one manifest aborts the whole run.
  - Paperclip's per-task worktree of an extension repository is not inside any instance.

**G2. Publishing needs a person.**
- **Sign-in needs a browser.** `mixos publish --yes` runs without prompts, but `mixos login` is a
  browser GitHub sign-in only.
- **Concurrent processes sign each other out.** The saved session's refresh token rotates on every
  refresh. The CLI re-reads the file and adopts a newer session before spending its own, but
  nothing locks the window between reading and saving (mixos-org `packages/cli/src/lib/api.ts`).
  Two processes that spend the same refresh token get the whole session revoked.
- **The CLI holds a broad, permanent token.** The session also carries the publisher's GitHub OAuth
  token, with `public_repo` over all their public repositories, and it never expires.
- **Nothing on the server can stand in for a person.** It has no GitHub token of its own: every
  GitHub read uses the publisher's (mixos-org `src/lib/github/client.ts`). A listing belongs to a
  Supabase user, and every write runs under row-level security as that user, with no service-role
  key by design. There is no machine credential.
- **Releases don't record who published them.** There is no publisher, actor or workflow column on
  releases.

**G3. The `/mixos` skill assumes a person in the chat and a MixOS tree as the working directory.**
- **It asks, stops and waits in many places.** Plan approval, missing connector operations, data
  shape questions, review fixes, remix's question for each action, deploy's confirmations.
- **It names one question tool.** `remix.md` names `AskUserQuestion`, which has no answer in a
  headless run.
- **It requires a browser check, but names no tool.** The repository has no browser automation.
- **It has no non-interactive mode.** `-q` asks more questions, not fewer.
- **An extension repository has no way to find it.** The skill exists only in core's
  `.claude/skills/mixos`, and the `_template` scaffolds carry no `AGENTS.md`, `CLAUDE.md` or pointer
  to the guides.

**G4. Nothing covers an extension repository's own lifecycle.**
- **No step creates or publishes one.** None of the `/mixos` actions creates the extension's
  repository, makes it public, tags a release or publishes it. The dev-instances plan already
  noted that "the relevant actions should say so".
- **`/mixos deploy` works only in a MixOS tree.** Its pre-flight, migration globs, `os-change`
  labelling and core-only files all assume one. The `lastUpdated` stamp depends on
  `.githooks/pre-commit`, which an extension repository doesn't have.

**G5. A connector's live path needs credentials only a person can provide.**
- **Nothing tests a specific connector.** `npm run verify:connectors` tests the base abstraction
  against a stub, not a named connector (`scripts/verify-connectors.ts`).
- **Without credentials, CI skips the live calls.** CI skips 503 routes.
- **The provider steps are human by design.** Provider console setup, entering credentials, Connect
  consent and Allow changes.

**G6. Two preconditions sit outside this plan.**
- **The core repository is private.** An anonymous tarball request for `mixoshq/mixos` returns 404.
- **The Registry signs in operators only.** mixos.org's `isSignInAllowed` returns `is_superadmin`
  only, and its kill switch is on.

Until both open, everything here works for the owner, who has core access and is an operator, and
for nobody else. The plan is built so the same pieces serve other developers the day both open.

## Decisions (locked with the owner, 22 November 2026)

1. **Extensions only.** The plan covers apps and connectors in their own repositories. Themes get
   whatever applies to them for free. Core development stays as it is.
2. **Full autonomy.** Agents build, verify, merge in extension repositories, tag and publish. People
   are asked only for what MixOS reserves to a person.
3. **Other developers, not only the owner.** Everything ships public and documented on mixos.org.
   It works with any agent harness where it can, and with Paperclip specifically where it must.

## Owner decisions (recommendations marked)

- **D1. Harness-neutral first; Paperclip is a package, not a plugin.** *Recommended.*
  - Phases 1 to 3 work for any agent harness, CI or person.
  - The only Paperclip-specific work is a markdown company package and a setup script (Phase 4).
  - No Paperclip plugin: its SDK is alpha and the coupling would break every few weeks.
- **D2. The checks live in core; the CLI only launches them.** *Recommended.*
  - `scripts/verify-extension.ts` ships with each core release, so what is verified against v0.13
    is v0.13's own rules.
  - `mixos verify` fetches that release, places the extension in it and runs the script.
  - `extensions.yml` calls the same script, so CI and a local verify are one path.
  - Consequence: verify works against core releases from the first one that ships the script.
- **D3. Which core release a verify runs against.** *Recommended:* the newest stable release by
  default.
  - `--against floor` adds the oldest release that reads every `$schema` the extension's files
    name: the maximum `since` in `docs/schemas/index.json`, raised to the first release with the
    script.
  - `--against <tag>` pins one.
  - The extension's workflow checks both newest and floor.
- **D4. Each run gets its own core copy, database and port.** *Recommended*, over a shared
  instance.
  - Core comes from the release tarball, pinned to the commit mixos.org lists for the tag, and is
    cached per release with `npm ci` done once.
  - A tarball has no `.git`, so `core-excludes` (which `npm ci` runs through `prepare`) does
    nothing, and nothing depends on git ignore rules.
  - A shared instance can't work: `.mixos/lock` is per checkout, and one bad manifest stops the
    generator for everyone.
- **D5. Extension code runs with an allowlisted environment.** *Recommended.*
  - Register runs the generator with only `PATH` and `TMPDIR` (`generatorEnv()`,
    `src/lib/repository/install.ts`). Verify does the same, plus what `extensions.yml` sets for a
    run:
    - the run's generated keys
    - `DATABASE_URL`, `PGSSLMODE`, `PORT`, `NEXTAUTH_URL`
    - `INITIAL_ADMIN_EMAIL` and `INITIAL_ADMIN_PASSWORD`: the release step creates the first admin
      only when both are set, and the smoke test signs in with them.
  - A harness's `GH_TOKEN`, model keys and anything else in the agent's environment never reach the
    extension's code, the build or the server.
- **D6. Browser checks and screenshots run in the CLI, with Playwright fetched on demand.**
  *Recommended.*
  - Playwright stays out of core's dependencies.
  - Screenshots land in a gitignored `.mixos/verify/` folder and are never written into
    `screenshots/` automatically. Declaring a listing image stays a choice, an agent's included.
- **D7. Trusted publishing through GitHub's OIDC token, not Registry tokens.** *Recommended.*
  - Every extension lives on GitHub, so a tag pushed by anyone, agent or person, publishes through
    the extension's own workflow, and no Registry credential exists to leak.
  - Scoped publish tokens wait for a harness that can't run GitHub Actions.
  - Fix the CLI's refresh race regardless (PR 2).
- **D8. Trust registered per listing or per GitHub account.** *Recommended: both*; account scope is
  opt-in.
  - **Listing scope:** one repository and workflow may publish releases of one listing.
  - **Account scope:** any public repository under the publisher's GitHub account, from a named
    workflow path, may create a listing owned by that publisher and publish to it. That is what lets
    agents ship a new extension with no sign-in.
  - At registration the owner chooses whether listings created this way start live or as drafts.
- **D9. How an OIDC publish writes.** *Recommended: (a).*
  - **(a)** A dedicated Postgres role, `registry_oidc`, that may execute only three SECURITY
    DEFINER functions: record a release, create a listing, set a yank. Its token is a Pages secret.
    How that token is minted is checked in PR 7.
  - **(b)** The service-role key, confined to one module. This contradicts the site's stated
    posture.
  - **(c)** Supabase third-party auth. Unverified for GitHub Actions tokens.
- **D10. Releases record how they were published.** *Recommended:* record and show now, sign later.
  - The record: `cli` or `github_actions`, and for a workflow its ref, run id, attempt and actor.
  - It is shown on the listing and in the install dialog.
  - It goes into the signed payload in a later format line. Core's and mixos.org's
    `release-signature.ts` must change together.
- **D11. A trusted workflow may yank, and nothing more destructive.** *Recommended.*
  - A yank is reversible and needs a reason, so a Release Manager agent can pull a bad release fast.
  - A yank has its own claim rules: a `workflow_dispatch` run on the default branch, from a workflow
    the trust names. A publish must come from a tag push.
  - Unpublish, archive and delete stay with a signed-in owner.
- **D12. Composite actions in a public `mixoshq/actions`, not a reusable workflow in core.**
  *Recommended.*
  - With a composite action, the OIDC `job_workflow_ref` names the extension's own workflow file,
    which is what trust is registered against.
  - `publish` works while core is private. `verify` does not: it downloads core, and a job's
    `GITHUB_TOKEN` can't read another private repository.
    - Until core is public, the action takes an optional `core-token` input from a secret. It is
      set only on the download step, which runs before any extension code, and is never written to
      disk.
    - Once core is public the input goes, and the job holds no secrets.
- **D13. What agents may do in an extension repository.** *Recommended.* This is "full autonomy"
  made concrete, so it is called out.
  - Create the repository private.
  - Make it public at its first release.
  - Merge their own pull requests once the verify check is green and the orchestrator's review stage
    passed.
  - Never merge a pull request authored outside the studio's own GitHub account.
  - Core keeps "never merges".
- **D14. Agent mode is explicit, and escalations are written down.** *Recommended.*
  - `MIXOS_AGENT=1` turns agent mode on. The skill does not detect Paperclip's variables.
  - An escalation is written to the plan file's **Open questions** and signalled with one final line
    `ESCALATE: <class> <plan path>#<anchor>`. Each harness turns that line into its own question;
    Paperclip's mapping is Phase 4's.
- **D15. The skill is published as a public mirror.** *Recommended* until core is public.
  - `mixoshq/skills` is tagged `mixos-vX.Y.Z` at each core release and doubles as a Claude Code
    plugin marketplace.
  - The studio vendors it at a tag. Paperclip can reference a skill pinned to a commit, but whether
    import fetches it is unconfirmed, so vendoring is the safe default.
- **D16. Live connector checks need sandbox credentials.** *Recommended.*
  - Connectors with API keys or client credentials get live checks with sandbox credentials that a
    person provisions once.
  - Three-legged OAuth connectors get the stub and contract checks, plus one human Connect check
    before their first release.
  - Never a real person's account: a connector's responses are text an agent reads.
- **D17. The studio package.** *Recommended:* `mixoshq/extension-studio`, MIT like the CLI, offered
  to the `paperclipai/companies` catalog after the dogfood.
- **D18. Who approves a brand-new extension's first release.** *Recommended: the Lead agent.* The
  setup script offers a human gate instead, one click per new extension, for owners who want it.
- **D19. Install leaves out an extension repository's own files.** *Recommended:* `.github/`,
  `.claude/`, `CLAUDE.md` and `AGENTS.md`, at any depth.
  - `.github/` is hygiene only: it has no effect inside an instance.
  - The other three matter. An operator's coding agent loads a `CLAUDE.md`, an `AGENTS.md` or a
    nested `.claude/skills` when it works in `apps/<slug>/`. Installed from a third-party publisher,
    they are a prompt-injection path into the operator's own agent.
  - That gap exists today for `.claude/`. The template files of Phase 1 would widen it to every
    extension.
  - Publishing them stays allowed: mixos.org refuses none of them, and the extension's own
    developers need them.

## The shape

```
Paperclip issue ──► agent in a worktree of mixos-<kind>-<name>
                       │  /mixos (agent mode) writes the plan, builds
                       │  mixos verify ──► cached core vX.Y.Z copy + own DB + own port
                       │                    static → registry → typecheck → lint → contract
                       │                    → smoke (apps) → browse (pages, screenshots)
                       ▼
                    pull request ──► mixoshq/actions/verify (contents: read, no secrets)
                       │  Verifier agent: independent mixos verify --browse, review stage
                       ▼
                    merge ──► Release Manager: version, release note, tag vX.Y.Z
                       ▼
                    tag push ──► mixoshq/actions/publish (id-token: write, checkout, nothing built)
                                   │ OIDC token + job GITHUB_TOKEN
                                   ▼
                    mixos.org: verify claims against a trusted publisher → the same publish
                    pipeline → signed release with provenance ──► instances install as today
```

A person appears only where an `ESCALATE: B` line asks for one: sandbox credentials, a Connect
consent, or a first-release approval if D18 goes that way.

## Structure

### Phase 1: verify an extension from its own repository

#### Core: `scripts/verify-extension.ts`

The script runs from the root of a core tree with the extension already placed at
`apps/<slug>`, `connectors/<slug>` or `themes/<slug>`, so the folder basename is the `registryId`:

```
npx tsx scripts/verify-extension.ts <kind>/<slug> [<kind>/<slug> …]   one build for all of them
  [--stages static,registry,typecheck,lint,contract,smoke,scopes]   default: all but scopes
  [--previous <kind>/<slug>=<dir>]   the extension at its previous release, for contract checks;
                                     <dir> is outside apps/, connectors/ and themes/
  [--serve]                   leave the server up after smoke; print the base URL and a creds file
  [--verdict <file>]          JSON verdict; exit 0 pass, 1 a check failed, 2 setup failure
```

It is built only from what already exists:

| Stage | What it runs | Applies to |
|---|---|---|
| static | `generate-project-registry.ts --check <kind> <dir> --verdict-file`. It reads text and imports nothing, but needs `src/generated/` from a registry run of core without the extension, which the CLI's cache step makes | all |
| registry | the full generator, which loads route and widget code | all |
| typecheck | `tsc --noEmit` | apps, connectors |
| lint | `eslint <dir>`, which carries the containment, design-system and contrast rules | apps |
| contract | with `--previous`: `contractProblems(before, after, { release: true })` (`src/lib/connectors/requirements.ts`), `editedRemixEntries` (`src/lib/apps/remix.ts`); `$schema` and `registryId` present (an error here, since nothing stamps them) | connectors, apps |
| smoke | keys from `generate-keys.ts`, `npm run release` (creates the first admin), `next build`, `next start`, `ci-extensions.ts activate`, `smoke-test-app.ts --skip-unavailable` | apps |
| theme report | `THEME_REPORT=1` table, alongside the static stage's contrast check | themes |
| scopes | `check-scopes.ts <name>`, which fetches the provider's scopes page, so it is off by default | connectors |

Requirements:
- **The database must be local.** `DATABASE_URL` must name a local database, by
  `describeDatabase()` (`src/lib/db/locality.ts`), as `ci-extensions.ts activate` already requires.
- **The environment is allowlisted** (D5). Any variable not on the list is dropped before a child
  process starts.
- **`extensions.yml` calls this script once**, for all changed apps and, new, all changed
  connectors, so the job still builds once. Its own steps become the script's. Two follow-on
  changes:
  - `scripts/verify-extension.ts` joins `CHECK_FILES` in `ci-extensions.ts` and the workflow's
    `paths`, which a unit test keeps equal.
  - `ci-extensions.ts` gains a `connectors` mode beside `apps`.

  In core CI the static stage is skipped: the extensions are already in the tree, and the
  registry stage follows at once in a job that holds nothing.

#### `@mixos/cli`: `mixos verify` and `mixos docs`

`mixos verify`, run in an extension's repository root:
1. **Detect the extension.** Reuse `detectProject` (`packages/cli/src/lib/project.ts`, which
   `check` and `publish` share). Only files git would commit are copied, which is what publish
   sees. `.git` and the D19 files are left out.
2. **Choose core releases** (D3) from mixos.org's `GET /api/v1/mixos/releases`, which gives tag and
   commit.
3. **Fetch and cache core.** Under a cache lock:
   1. Download the tarball pinned to the commit into `~/.cache/mixos/core/<tag>-<sha>/`.
   2. Run `npm ci` once.
   3. Run `npm run registry` once on core alone, before any extension is placed, so the static
      stage has the registered manifests it reads (`src/generated/` is gitignored, so a tarball
      lacks it).

   While core is private, the download authenticates with `GH_TOKEN` or `gh auth token` when
   present. That token is used for the download only and never passed on (D5).
4. **Make the run's workspace.** Copy the cached release to `~/.cache/mixos/runs/<id>/core/`:
   copy-on-write (`cp -c` on APFS, `--reflink=auto` on Linux), else a plain copy.
   - Place the extension.
   - Place the connectors it depends on. For each `connectors` and `optionalConnectors` entry:
     - From its Registry release, through the same install manifest, pinned commit and content
       hash an instance uses.
     - Or from a local path, with `--with connectors/<name>=<path>`. That is how an app is verified
       against a connector version that isn't released yet.

     The generator skips a missing connector, but `tsc` and `next build` fail on an app that imports
     its types, as `grocery-list-86fd91e1` does.
   - Place `--previous` (the newest earlier tag, from `git describe`) in
     `~/.cache/mixos/runs/<id>/previous/`, outside the core tree, so the generator never reads it
     as a second extension.
5. **Make the database.** Use `MIXOS_VERIFY_DATABASE_URL` (a local admin URL; the run creates and
   drops `mixos_verify_<id>`), or else start a `postgres:17` container on a free port. The database
   role needs CREATEROLE, as `release.ts` applies app migrations as per-app roles.
6. **Limit concurrency.** At most `MIXOS_VERIFY_CONCURRENCY` runs (default 2) build at once on one
   machine, by lock files in the cache.
7. **Run** `scripts/verify-extension.ts` from the workspace.
8. **Browse** with `--browse`: fetch Playwright's Chromium into the cache on first use and sign in
   as the run's admin.
   - Load every page the app declares, from the workspace's generated registry, at 1280×800.
   - Fail on a non-2xx document, an uncaught exception, a console error or an error boundary.
   - Write a screenshot per page to `.mixos/verify/<tag>/` in the extension repository.
9. **Report** a summary per release, or `--json`. `--keep` keeps the workspace; `--serve` keeps the
   server until Ctrl-C, for an agent's edit-and-look loop.
10. **Clean up.** `mixos verify --gc` keeps the newest three cached releases.

Two more commands use the same cache:
- **`mixos docs [--against <tag>]`** prints the path of the cached release's `docs/`,
  `apps/AGENTS.md` and `connectors/AGENTS.md`. An agent in an extension repository then reads the
  guides for the version it builds against, offline.
- **`mixos new <kind> <name> [--dir <path>]`** runs the cached release's
  `scripts/new-extension.ts --repo`. Scaffolding needs a core tree, and `~/mixos-dev` is not
  assumed.

#### `mixoshq/actions` (new, public)

- **`verify`:** a composite action that runs `npx @mixos/cli@<pin> verify --against both --json`
  and uploads the screenshots and verdict as an artifact.
  - It is meant for `pull_request` and `push`, with `contents: read` only, plus the optional
    `core-token` while core is private (D12).
  - It checks out with `fetch-depth: 0` and tags, or `git describe` finds no previous release and
    the contract stage silently has nothing to compare.
- **`publish`:** Phase 2.

#### Templates and install

- **The scaffolds gain the files a repository of its own needs.** `apps/_template/`,
  `connectors/_template/` and `connectors/_template-oauth/` gain:
  - `.github/workflows/mixos.yml`: verify on pull request; publish on a `v*` tag, in two jobs.
  - `AGENTS.md`: what the extension is, "read the guides via `npx @mixos/cli docs`", the hard
    invariants by link, and how to verify and release.
  - `CLAUDE.md`, containing `@AGENTS.md`.
  - A `.gitignore` with `.mixos/`.
- **None of them changes an app.** None is code, and nothing in the generator or mixos.org's publish
  check refuses them. The containment scan skips dot-directories, and the generator refuses only an
  entry point the platform would load from one.
- **Write the template's `AGENTS.md` carefully.** `npm run new` rewrites a quoted or backticked
  `_template` in `.md` files (`scripts/new-extension.ts`), so it must not quote the template's
  folder name.
- **Install leaves out the D19 files.** Today the left-out rule matches file names only, on the last
  path segment. So this needs:
  - a directory rule for `.github/` and `.claude/`, beside `LEFT_OUT_NAMES` in
    `src/lib/repository/left-out.ts`
  - `leaveOut` in `install.ts`
  - `LeftOutSchema`, a `z.enum` of names that is stored in the pending sidecar and in audit rows,
    widened
  - new wording for the "doesn't install git control files" message

  mixos.org's publish check needs no change, since publishing them stays allowed.
- **`npm run new` accepts `--repo`.** It writes the extension straight into a new folder ready to
  become its own repository, rather than into `apps/`. `mixos new` calls it.

### Phase 2: trusted publishing

#### mixos.org: migration `0026_trusted_publishing.sql`

- **`listings.repo_id` and `listings.repo_owner_id` (bigint).** GitHub's stable ids, with nothing to
  match OIDC claims against today. They are filled on the next publish from the
  `GET /repos/{owner}/{repo}` that `checkPublishAccess` already makes.
- **`trusted_publishers`.** Columns:
  - `id`, `publisher_id` (the owner), `scope` (`listing` or `account`), `listing_id` (null for
    account scope)
  - `repository_owner_id`, `repository_id` (null means any repository of that owner, account scope
    only)
  - `workflow_path` (e.g. `.github/workflows/mixos.yml`), `environment` (nullable)
  - `new_listings` (`live` or `draft`, account scope)
  - `created_at`, `revoked_at`

  Row-level security: an owner manages their own rows only.
- **Provenance on `releases`.** `published_via` (`cli` or `github_actions`), `workflow_ref`,
  `run_id`, `run_attempt`, `actor`. Added to `refuse_release_change` so they are as fixed as the
  rest.
- **`record_trusted_release(...)`, `create_trusted_listing(...)` and `set_trusted_yank(...)`.**
  SECURITY DEFINER, executable only by `registry_oidc` (D9). Each:
  1. Re-checks that an active trusted-publisher row matches the claims it is given.
  2. Re-checks that the owner may still publish. While the Registry is operator-only, that means
     the owner is still a superadmin, so a demoted operator's trusts stop working; the demotion
     revokes them too.
  3. Does the reads that today's pipeline makes as the signed-in user under row-level security:
     - the listing, by repository and subpath
     - the previous releases, for the version order and the connector contract
     - registryId availability, with the owner passed in place of `auth.uid()`.
       `check_registry_id` is granted to `authenticated` only and compares `auth.uid()`
       (`0024_registry_ids.sql`), so it gets an owner-taking variant.
  4. Writes as the listing's owner.

  The existing triggers still apply: the registryId binding, a published listing needs a release,
  and immutability.

#### mixos.org: the OIDC path

- **`src/lib/registry/github-oidc.ts` verifies the token** (RS256 via WebCrypto) against
  `https://token.actions.githubusercontent.com/.well-known/jwks`. The JWKS cache is per isolate and
  never shares an in-flight promise across requests, which is the lesson of the
  15 November 2026 Error 1101 incident recorded in `scripts/kill-switch-runtime.mjs`. It requires:
  - `iss`, and `aud` equal to `https://mixos.org`
  - `exp`, `nbf` and `iat` within skew
  - `ref_type` `tag`, `event_name` `push`
  - `repository_visibility` `public`
  - `repository_id` and `repository_owner_id` matching a trusted publisher
  - `job_workflow_ref` equal to `<owner>/<repo>/<workflow_path>@<ref>`
  - `environment`, when the trust names one
- **`POST /api/cli/v1/publish` accepts an OIDC bearer.** It is marked by `x-mixos-auth: github-oidc`,
  with `x-github-token` set to the job's `GITHUB_TOKEN`.
  - **Three of today's checks are replaced by the trusted-publisher match.** A `contents: read` job
    token holds neither push access nor a user, so these three would all refuse it:
    - `requireGitHub`, which calls `GET /user` and compares the account with the publisher
    - `checkPublishAccess`'s `permissions.push`
    - the session's identity
  - **What the server checks instead.** `GET /repos/{owner}/{repo}` with the job token must return
    the claimed `repository_id` and a public repository.
  - **The rest of the pipeline is unchanged.** It reads the tag, manifest, tree, screenshots and
    tarball, inspects and checks the release, and signs it. Those GitHub reads use the job token, so
    the server still holds no GitHub token of its own.
  - **Its database reads and writes go through the three functions**, as `registry_oidc`.
  - **It sits under `/api/cli/`.** So the kill switch's `api_disabled` governs it, not the
    `site_disabled` redirect.
- **The yank route accepts the same bearer, for yank and unyank only** (D11). It applies the yank
  claim rules and writes through `set_trusted_yank`.
- **New API for trusted publishers.** `GET/POST/DELETE /api/cli/v1/trusted-publishers` for a
  signed-in owner, plus a Trusted publishers section on the account page.
- **The listing and the install manifest (`/api/v1/<kind>/<slug>/install`) carry provenance.** Core
  reads it into its install types and shows it in the install dialog (PR 8b).
- **A rate-limit rule for `/api/cli/v1/publish`**, which has none today. This is Cloudflare
  dashboard configuration, so PR 8 documents it in `SETUP.md` beside the `/api/v1/*` rules.
- **Previews stay refused.** They have no signing key.

While the Registry signs in operators only, only operators can create trusted publishers. The
functions' re-check of the owner keeps that true afterwards.

#### `@mixos/cli`

- **`mixos publish --oidc`.** On by default when `ACTIONS_ID_TOKEN_REQUEST_URL` is set and there is
  no session. It requests a token with the mixos.org audience and sends `GITHUB_TOKEN`.
- **`mixos trust add --workflow <path> [--account] [--environment <name>] [--new-listings
  live|draft]`, plus `mixos trust ls` and `mixos trust rm <id>`.**
- **A lock around read-refresh-save** (`credentials.json.lock`, `O_EXCL` with a stale timeout).
  `api.ts` already adopts a session another process refreshed; the lock closes the window between
  reading and saving, where two processes can still spend one refresh token (PR 2, independent of
  the rest).

#### `mixoshq/actions/publish`

A composite action. Its job needs `id-token: write` and `contents: read`. It runs
`npx @mixos/cli@<pin> publish --oidc --yes "$GITHUB_REF_NAME"`.

- **It checks out the extension.** `publish` finds the manifest, the `origin` remote and the tag from
  a checkout (`detectProject`, `resolveSource`, `chooseTag`). It checks out with
  `persist-credentials: false` and tags fetched.
- **Nothing is installed, built or run.** The extension's code never executes in the job holding
  `id-token: write`.

### Phase 3: the `/mixos` skill without a person

#### Agent mode (`MIXOS_AGENT=1`)

`SKILL.md` gains an Agent mode section. Each action file gains an "In agent mode" list naming each
of its pause points and what to do instead. The pause points come from the inventory of
22 November 2026, which classified every one:

| Class | What it is | What agent mode does |
|---|---|---|
| **A** | A design or judgment question | Decide from the plan, the guides and the existing code. Record the decision and its reason under **Decisions (made by the agent)** in the plan, then continue. When the plan marks approval as required, write the question under **Open questions**, end with `ESCALATE: A …` and stop. Approval is required for a new extension, a major connector version, a remix action that removes or leaves the instance, or a conversion of third-party code. |
| **B** | Needs a person: credentials, consent, licence, publicity | Write the exact ask under **Open questions**: what, where and why. End with `ESCALATE: B …` and stop. Never work around it: no placeholder credentials, no skipped consent. |
| **C** | A browser or visual check | `mixos verify --browse`. Name the screenshots in the report. Never claim a look that has no screenshot. |
| **D** | An environment assumption | The extension's repository plus `mixos verify`, never `~/mixos-dev`. `init`, `upgrade`, `help` and `deploy release` (core's) refuse in agent mode with one line saying why. |

- **No question tool in agent mode.** `AskUserQuestion` (named in `remix.md`) and "the question tool"
  (`help.md`) are never called.
- **Resuming works as it does today.** `convert` and `remix` already resume from a plan path.
  `app` and `connector` gain the same, so that an answered escalation resumes.
- **Paths in an extension repository resolve against core.** When the working directory is an
  extension repository, the skill's `docs/`, `scripts/` and `src/` paths refer to the core tree
  that `mixos docs` prints.

#### Extension repositories

- **`/mixos app create` and `/mixos connector create` end with a new step: make it a repository of
  its own.**
  - Scaffold with `mixos new <kind> <name>`, then `git init`.
  - `gh repo create <owner>/mixos-<kind>-<name> --private --source . --push`.
  - The template's workflow is already in place. In agent mode the step runs without asking (D13);
    otherwise it is offered.
- **`/mixos deploy` gains an extension mode.** It is chosen when the git root has `app.json`,
  `connector.json` or `theme.json` at the top.
  - **Pre-flight is `mixos verify`.**
  - **Pull requests** go against the extension repository's default branch, and core-only files
    (`WHATS-NEW.md`, the root `release-notes.json`, Danger) are never touched.
  - **`lastUpdated`** is stamped by a new `mixos stamp`, which applies `scripts/stamp-updated.ts`'s
    rule from the cached release. An extension repository has no pre-commit hook.
  - **In agent mode it merges** once the verify check is green (D13).
- **`/mixos deploy release` in extension mode:**
  1. Choose the version. For a connector this follows the contract (a new method means a minor;
     a removed or changed method means a major), and the tag must equal `connector.json`'s
     `version`, as mixos.org requires. For an app or a theme, the change decides.
  2. Require a line in `release-notes.json`.
  3. Stamp, open the pull request and merge it.
  4. At the first release, make the repository public, before any tag is pushed. A tag pushed while
     it is private gets a token with `repository_visibility: private`, which the trust check
     refuses, as `checkPublishAccess` refuses a private repository today. In agent mode this happens
     only when D13 holds and the first-release approval of D18 is in.
  5. Tag `vX.Y.Z` on the merge commit and push the tag. The publish workflow does the rest.

#### Live connector checks with sandbox credentials (D16)

- **Core: `scripts/verify-seed-connector.ts <name> --credentials <file>`.** It writes the
  credentials into the run's throwaway database through the same encryption `configureConnector`
  uses. It refuses a database that isn't local, as `ci-extensions.ts` does. `--allow-writes` turns
  on Allow changes, for sandbox accounts only.
- **`mixos verify --credentials <file>`** (refused if the file is inside the extension's folder):
  1. Seeds the credentials.
  2. Calls `testConnection()`.
  3. Runs an app's smoke test without `--skip-unavailable`, so its live read path must answer.
- **Three-legged OAuth connectors have no live check headlessly in v1.** Before the first release,
  `ESCALATE: B` asks a person to run `mixos verify --serve --credentials …`, press Connect, and
  confirm.

#### Distributing the skill (D15)

- **At each core release, the skill goes to the public mirror.** `/mixos deploy release` (core's)
  gains a step that pushes `.claude/skills/mixos/` to `mixoshq/skills` tagged `mixos-vX.Y.Z`, with a
  Claude Code plugin manifest.
- **When core goes public**, the mirror can give way to core's own path (a follow-up).

### Phase 4: the MixOS Extension Studio for Paperclip

`mixoshq/extension-studio` (new, public, MIT) is an Agent Companies package, written to what
Paperclip's importer actually reads (`server/src/services/company-portability.ts` at
v2026.1117.0):

```
COMPANY.md              name, slug, description, plus schema, version, license, authors and goals
                        (which the paperclipai/companies catalog asks for)
README.md, LICENSE
.paperclip.yaml         schema paperclip/v1, schemaVersion 7
                        company.requireBoardApprovalForNewAgents: true
                        agents.<slug>: adapter (claude_local, runner auto), model,
                          env MIXOS_AGENT=1, budgetMonthlyCents, runtime.heartbeat,
                          inputs.env GH_TOKEN and MIXOS_VERIFY_CREDENTIALS_* (kind secret, optional)
                        routines.<slug>: triggers and variables
agents/lead/AGENTS.md                  reportsTo: null (the board)
agents/connector-engineer/AGENTS.md    reportsTo: lead
agents/app-engineer/AGENTS.md          reportsTo: lead
agents/verifier/AGENTS.md              reportsTo: lead
agents/release-manager/AGENTS.md       reportsTo: lead
skills/mixos/                          vendored from mixoshq/skills at a tag, metadata.sources pinned
skills/mixos-studio/SKILL.md           the studio's working rules (below)
skills/mixos-escalate/SKILL.md         ESCALATE line → a Paperclip interaction (below)
tasks/onboard-extension/TASK.md        routine with variables repoUrl, kind, name
tasks/mixos-release-watch/TASK.md      recurring, daily
tasks/scope-drift/TASK.md              recurring, weekly
scripts/setup.ts                       run once by a board member after import (below)
```

**The roles:**

| Agent | Works | Holds |
|---|---|---|
| Lead (the CEO slot) | Turns goals into extension issues; approves plans, which are mirrored to the issue as the `plan` document; answers `ESCALATE: A`; approves a new extension's first release (D18) | Priorities |
| Connector Engineer | `/mixos connector`, by the contract: mirror the provider, minor versions add only | Connector repositories |
| App Engineer | `/mixos app`. A missing connector operation becomes a blocker issue for the Connector Engineer, and the app then names the new version | App repositories |
| Verifier | Runs its own `mixos verify --browse` on the pull request head in a fresh workspace; reviews against the invariants and the plan; attaches screenshots; approves or asks for changes | The review stage |
| Release Manager | `/mixos deploy` in extension mode: merges, writes release notes, tags; runs the routines; yanks a release that breaks installs (D11) | Releases |

**`mixos-studio` rules:**
- One Paperclip project per extension repository.
- Every build issue ends with a passing `mixos verify` and the Verifier's review.
- Releases happen only by tag.
- Never merge a pull request authored outside the studio's GitHub account (D13).
- Never use a real person's account for a connector check (D16).
- Every `ESCALATE` becomes an interaction, never a guess.

**`mixos-escalate`** handles both of Paperclip's runners: `request_human_input` on the native runner,
and `POST /api/issues/{id}/interactions` with `curl` on `claude_local`.
- **`ESCALATE: A`** becomes `ask_user_questions` addressed to the Lead (`addresseeAgentId`), with
  `continuationPolicy: wake_assignee`.
- **`ESCALATE: B`** becomes `request_confirmation` with `resolverPolicy: human_only`. Paperclip's
  default resolver, `anyone`, would let any agent answer, the asker included.
- The issue moves to `in_review` with a comment saying what it waits on. On wake, the agent re-reads
  the interaction and resumes the action from its plan path.

**`scripts/setup.ts`** is idempotent and matches existing objects by name. It exists because some
things can't be put in a package (read from the importer at v2026.1117.0):
- **Execution policies:** a review stage by the Verifier on build issues, and an approval stage by
  the Lead (or a person, D18) on first releases.
- **Company and project budgets.** A package can carry per-agent budgets only.
- **Secret bindings.** Inputs are declared `optional`, because the CLI and UI imports send no secret
  values and a `required` input would fail them. This is inferred from the code, not tested.
- **Heartbeats on.** Import always turns them off.

**Onboarding an extension:** Paperclip has no project templates, and agents can't set workspace
commands.
1. The Lead runs the `onboard-extension` routine with `repoUrl`, `kind` and `name`.
2. It creates the project with `POST /api/companies/{id}/projects` and `repositoryUrls`, plus a
   `git_worktree` execution workspace policy.

No provision command is needed: `mixos verify` brings its own core copy, so a bare worktree of the
extension repository is enough. That removes the "must sit at `<instance>/apps/<slug>`" problem
rather than working around it. Isolated per-task worktrees need Paperclip's experimental instance
flag "Enable Isolated Workspaces". The README says so, and it is the importing person's one
instance setting.

**Routines:**
- **`mixos-release-watch` (daily).** Compares mixos.org's newest stable MixOS release with the one
  each extension last verified against, and opens an upgrade issue per extension when a newer one
  fails verify.
- **`scope-drift` (weekly).** Runs `mixos verify --stages scopes` per connector and opens an issue
  when a provider's scope catalogue changed. A new write scope is called out.

**Secrets the package names (none are Registry credentials):**
- `GH_TOKEN`: create repositories, push, open and merge pull requests, and edit workflows.
- One `MIXOS_VERIFY_CREDENTIALS_<NAME>` per connector with a sandbox account.

**Updating the package.** Re-importing creates tasks and routines again, so the README gives the
update command: `paperclipai company import … --ref <tag> --include agents,skills --collision
replace`. The routines are left alone.

**The Paperclip version tested** is stated in the README. Each new Paperclip release is a reason to
re-run the dogfood, not an assumption.

### Phase 5: dogfood and docs

- **Dogfood both connector paths.** All four of the owner's connectors are three-legged OAuth, and
  `todoist` is also user-scoped. So:
  - **The live-check path:** a new API-key connector, for a provider with a free sandbox account
    (chosen at dogfood time), and a new small app on it. The app's plan needs an operation the
    first release of the connector lacks, which exercises the blocker flow. This also exercises
    `/mixos connector create` from scratch.
  - **The OAuth path:** a minor release of `todoist-2e9a3c34`, with its one human Connect check.

  Record what broke under Review notes.
- **Bring the existing extension repositories onto the new template files.** `careers-baa28a1b`,
  `grocery-list-86fd91e1`, `gmail-7ee690f8`, `google-sheets-08a73eca` and `todoist-2e9a3c34`.
  `grocery-list` and `todoist` have no repository yet.
- **mixos.org, native pages:**
  - `src/content/docs/docs/extending/verify.md`
  - `extending/trusted-publishing.md`
  - `extending/paperclip.md`
  - `cli.md` updated
  - entries in the explicit "Extending MixOS" sidebar (`astro.config.mjs`)
- **Core:** the `apps/AGENTS.md` and `connectors/AGENTS.md` Verify sections say "or `mixos verify`
  from the extension's own repository".
- **mixos.org, by hand:** `sync:docs` copies only core's `docs/`, not the `AGENTS.md` files. The
  hand-written `extending/*/technical-details.md` pages need the same edit.

## Pull requests

| # | Repository | What | Needs |
|---|---|---|---|
| 1 | mixos | `scripts/verify-extension.ts`, taking several extensions in one build; `extensions.yml` calls it for changed apps and connectors; `ci-extensions.ts` connectors mode; `CHECK_FILES` and `paths` | — |
| 1b | mixos | Install leaves out the D19 files: the directory rule, `LeftOutSchema`, the message | — |
| 2 | mixos-org | CLI: lock around read-refresh-save | — |
| 3 | mixos-org | CLI: `mixos verify` (no browse), `--with`, `mixos docs`, `mixos new`, the cache, `--gc` | 1 in a core release |
| 4 | mixos-org | CLI: `--browse` | 3 |
| 5 | mixoshq/actions | `verify` action (`fetch-depth: 0`, optional `core-token`) | 3 |
| 6 | mixos | Templates (workflow, `AGENTS.md`, `CLAUDE.md`, `.gitignore`), `npm run new --repo` | 1b, 5 |
| 7 | mixos-org | Migration 0026, the three functions and the owner-taking registryId check, the `registry_oidc` role, database tests | — |
| 8 | mixos-org | OIDC verification, publish and yank routes, trusted-publishers API and account UI, provenance on listings and the install manifest, the rate-limit rule in `SETUP.md` | 7 |
| 8b | mixos | Provenance in the install types and the install dialog | 8 |
| 9 | mixos-org | CLI: `publish --oidc`, `mixos trust` | 8 |
| 10 | mixoshq/actions | `publish` action | 9 |
| 11 | mixos | Agent mode in the skill | 3 |
| 12 | mixos + mixos-org | `/mixos deploy` extension mode, the own-repository step in `app` and `connector` create, `mixos stamp` | 6, 10, 11 |
| 13 | mixos + mixos-org | `verify-seed-connector.ts`, `mixos verify --credentials` | 1, 3 |
| 14 | mixos | The skill mirror step in core's release | 11 |
| 15 | mixoshq/extension-studio | The package, `setup.ts`, README | 10 to 14 |
| 16 | — | Dogfood, the fixes it finds, existing repositories onto the template | 15 |
| 17 | mixos-org + mixos | Docs pages (each phase's page can land with that phase) | — |

PRs 1, 1b, 2 and 7 can start in parallel.

## Tests

- **`verify-extension.ts`:**
  - Fixture apps and connectors: a clean one; one per stage failure (static, registry, typecheck,
    lint, contract, smoke); a connector whose new release removes a method without a major.
  - The environment allowlist: a variable set in the parent never reaches a child.
  - The local-database refusal.
  - A `--previous` folder is never read as a second extension.
  - An app that imports a connector's types passes with the connector placed and fails without it.
- **Install's left-out files:** each D19 file and folder is left out at any depth, and recorded in
  the sidecar and the audit row.
- **CLI verify:**
  - Release choice: latest, floor, a pinned tag, and a floor below the first release with the
    script.
  - Cache: concurrent runs share one `npm ci` under the lock.
  - Workspace copy and file selection: ignored files are left out, as are `.git` and `.github/`.
  - Concurrency limit.
  - `--credentials` refused inside the extension folder.
- **CLI refresh lock:** two processes refreshing at once spend the refresh token once. This extends
  `packages/cli/test/api.test.ts`.
- **OIDC verification**, with a locally signed JWKS and token, one case each:
  - wrong `aud`; expired; a branch ref; `pull_request` event; a private repository
  - mismatched `repository_id`; wrong `job_workflow_ref`; a revoked trust; a demoted owner
  - account scope creating a listing live, and as a draft
  - a yank from `workflow_dispatch` on the default branch accepted, and a yank from a tag push or a
    branch other than the default refused
- **Database tests** (`supabase/tests/`):
  - `registry_oidc` can execute only the three functions.
  - Provenance columns can't change after insert.
  - `create_trusted_listing` respects the registryId binding.
- **Agent mode:** a fixture conversation per action checks that no question tool is called, each
  pause point writes **Open questions** and ends with an `ESCALATE` line, and resuming from the plan
  path continues. This is a scripted Claude Code run, recorded, not a unit test.

## Verification

- **Phase 1:** `mixos verify` passes from a standalone clone of `mixos-connector-gmail` and of
  `careers`, against the newest and the floor release, with no instance running. It fails, naming
  file and line, on a seeded mistake per stage. Two verifies in parallel on one machine both pass.
  `--browse` writes a screenshot per page of `careers`.
- **Phase 2:** an operator registers a trusted publisher for a test listing. Pushing a tag in its
  repository publishes a release that an instance installs, that verifies its signature, and that
  shows "published by workflow `mixos.yml`, run N". A tag from an unregistered workflow is refused.
  A yank from the workflow works, and an unpublish from it is refused. Both are tested against a
  local Supabase first, never against the live Registry without asking.
- **Phase 3:** in a headless Claude Code run with `MIXOS_AGENT=1`:
  - **On the dogfood's API-key connector,** `/mixos connector update` adds a method, records its
    decisions, verifies, and stops with `ESCALATE: B` for sandbox credentials when none are given.
    Once they are given it resumes and finishes with a live `testConnection()`.
  - **On `todoist`,** the same run stops with `ESCALATE: B` for the human Connect check, and
    finishes once a person has pressed Connect in `mixos verify --serve` and confirmed.
- **Phase 4:** in a fresh Paperclip instance:
  1. Import the package and run `setup.ts`.
  2. Onboard the API-key connector and the new app.
  3. Assign the app issue.

  The run ends with a connector minor release and an app release that names it, a blocker issue
  between them, and screenshots on the review. The only human actions are the sandbox credentials,
  given once, and the first-release approval if D18 goes that way.
- **All PRs:** `npm test`, `npm run typecheck`, `npm run lint` and `npm run build` in core. On
  mixos.org, `npm run test:cli`, `npm run test:db` and `npx astro check`.

## Risks, and what this plan does not do

- **Paperclip churn.** Kept to one repository of markdown and one setup script. A breaking release
  costs an edit there, not a MixOS change.
- **Cost.** Every verify is a production build. The only measurement is a warm local
  `next build` of about 13 s, of which about 9 s was TypeScript; cold builds on a fresh copy will be
  slower. PR 3 measures it, and the concurrency limit, the cache and per-agent budgets bound it.
- **Autonomous publishing to a public Registry.** Bounded by the following, so an install can see
  what wrote a release and an owner can stop it:
  - containment at build and install
  - signed releases
  - Register on every instance
  - provenance on every release
  - opt-in, revocable account-scope trust
  - yank by workflow
- **Prompt injection.**
  - Connector checks use sandbox accounts only.
  - Pull requests from outside the studio's account are never merged by agents.
  - Public GitHub issues are not fed to agents by this plan.
  - An installed extension's `CLAUDE.md`, `AGENTS.md` and `.claude/` never reach an operator's
    checkout (D19).
- **Not done:**
  - a Paperclip plugin
  - a hosted verify service
  - agents working on core
  - auto-merge in core
  - Registry credentials in an agent's hands
  - a real person's account in a check

## Follow-ups

- Importing a sandbox OAuth grant, so three-legged connectors get live checks without a person.
- Provenance inside the signed payload: a new format line in both `release-signature.ts` files.
- When core is public: the skill from core's own path, and tarballs without a token.
- `mixos dev`: a watch mode that syncs the worktree into a kept workspace under `next dev`.
- Widgets in the browse stage: a rendered dashboard per widget.
- Feeding public GitHub issues to the studio behind Paperclip's `low_trust_review` preset.
- A Paperclip plugin for Registry events, only if routines prove too coarse.

## Review notes

**22 November 2026, fact-check.** A separate read checked the first draft against core, mixos.org
and `~/mixos-dev`. These corrections are now in the plan:
- **The publish action needs a checkout.** It still builds nothing.
- **The OIDC path replaces three checks.** `requireGitHub`, `checkPublishAccess`'s push check and
  the row-level-security reads are taken over by the trusted-publisher match and the SECURITY
  DEFINER functions.
- **There is a third function for yanks.** It has its own claim rules.
- **A repository goes public before its first tag.**
- **The `verify` action needs core read access** while core is private.
- **The static stage needs a registry run of bare core,** done in the cache step.
- **Apps need their connectors placed** (`--with`).
- **The dogfood uses an API-key connector** for the live-check path, since `todoist` is
  three-legged OAuth and user-scoped.
- **Leaving out `.github/` needs a directory rule.** This also surfaced D19: an installed
  extension's agent files are a prompt-injection path.
- **The verify environment allowlist** gained the admin and URL variables.
- **`extensions.yml` builds once** for several extensions.
- **Operator demotion revokes trusts.**
- **Smaller corrections:** sync scope, wording and paths.

Paperclip importer details (schema version, heartbeats forced off at import, `--include` with
`--collision replace`, `request_human_input`, the isolated-workspaces flag) were read from
Paperclip's source by the research pass, but are not re-checked against a local copy. PR 15 checks
them against the Paperclip release it targets.
