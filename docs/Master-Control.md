# Cryptic Design Command · Master Control

Local implementation record, December 22, 2026. Base [7226d4f](https://github.com/CrypticDesign/CrypticDesign.net/commit/7226d4f96bbf4770b6bddb884d0cea8741d660db). Proposed operator label pending Robert’s terminology decision.

## Discovery and execution plan

1. Retain [Command v2](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/435191809) as the in-platform administrative environment. [Master Control v19](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/418938882) and [CRY-205](https://crypticdesign.atlassian.net/browse/CRY-205) own organization operations. Keep the current Command Center dashboard, brief feeds and focused dashboards separate. The retired dashboard stays retired.
2. Use [CRY-242](https://crypticdesign.atlassian.net/browse/CRY-242) for platform work. Reuse [CRY-295](https://crypticdesign.atlassian.net/browse/CRY-295) for Command architecture and [CRY-270](https://crypticdesign.atlassian.net/browse/CRY-270) for governance preview (CRY-252 is a closed duplicate). Both are To Do and preview-only. Propose a linked implementation story under CRY-242 for production readiness with [CRY-331](https://crypticdesign.atlassian.net/browse/CRY-331) and [CRY-533](https://crypticdesign.atlassian.net/browse/CRY-533), both To Do. No new epic needed. Keep franchise material in [SIN-9](https://crypticdesign.atlassian.net/browse/SIN-9) and campaign execution in [SIN-21](https://crypticdesign.atlassian.net/browse/SIN-21), both Backlog.
3. Under [Platform Architecture v16](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/440041473) and [IA v12](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/434667532), extend the existing isolated operator area. [CRY-400](https://crypticdesign.atlassian.net/browse/CRY-400) is Done but its fixture and session boundary remain local, default off. Keep its MFA, host isolation, short sessions and CSRF protection. Require additional property-specific grants and transaction-time checks. No permission derived from account tier or Character. [Account authority](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/446398465).
4. Establish one contract for both sides using the [Development Diary Creation handoff](https://chatgpt.com/c/6b24cb20-4f48-83ea-a80b-21acd4ba2ba0), Package 01 §§8–16. No delivered contract or communications route was found on main, in open PRs, the relevant Jira or Confluence searches, or local worktrees. Treat its requirements as proposals checked against live routes and policy. Stabilize the shared types, destination registry, projection and contract tests locally before connecting publication. Existing releases and professional articles are static. RPG content is game state. None provides editorial revision storage. Preserve those records, identifiers, rights checks and routes.
5. Reuse Supabase/Postgres, model separate draft, immutable revision and active pointer, project only authorized content on the server and verify denial, concurrency, rollback and recovery in an isolated local database. Use the same display components for preview and delivery. Preserve public discovery and development-game gating. Test in a real browser at desktop and narrow widths, then run the repo checks. No production activation.
6. Keep billing and [membership](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/435093505) untouched. [CRY-290](https://crypticdesign.atlassian.net/browse/CRY-290) supplies the grant resolver. [Tier packaging](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/478707713) remains cumulative, with explicit entitlements. [Creator Studio](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/478674945) retains submission rights only. Preserve [Community](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/460029953) discovery under CRY-492 and completed CRY-503. No messaging, moderation, missions, social graph or progress changes.
7. Defer other domains until separately scoped. Future modules can group properties, releases and assets, Community, membership and creators, analytics, operations and administration. Keep agents draft-only. No scheduling without a verified durable worker. [CRY-517](https://crypticdesign.atlassian.net/browse/CRY-517) is Done for consent-based analytics. Keep operator data out of GA. No reporting connector, readership or conversion estimates.

All gameplay evidence here is WORKING, test only. Robert owns disclosure and rights clearance, production authorization, official names, deployment and any external tracking changes.

## Shared franchise contract

The first initiative and Command share [editorial.ts](../src/lib/editorial.ts), [server delivery](../src/lib/editorial-server.ts), [article presentation](../src/components/EditorialArticle.tsx) and [the local migration](../supabase/migrations/202612220001_editorial.sql). These are locally implemented choices for coordination with Package 01. No conflicting remote contract was available. Keep one UUID per article and one globally unique slug, locked on first commit. Existing release slugs are reserved. Each active revision owns a snapshot of its byline, authoring fields, classifications, ordered sections, asset IDs and credits, placement, rights, provenance, disclosure, approval evidence, actor and timestamp. Canonical links use `/releases/{slug}`. Existing static releases retain precedence.

| Placement key | Existing route and presentation |
| --- | --- |
| singularis.arcade | /products/singularis#development, below the existing gameplay or access boundary |
| singularis.communications | /products/singularis#communications, the franchise listing on the same product page |
| singularis.video | /entertainment/video?filter=singularis |
| singularis.music | /audio?filter=singularis |
| community | /community, discovery only |
| myhome | / for a signed-in member with a profile |

Singularis owns the four namespaced keys. Lifa and Cryptic Signal can use the two common keys if separately granted. There is no new public root, global navigation or social feed. The two product slots are independent. Selecting both displays two contextual references to the same release. Each listing selects up to 20 recent live records, with featured items first within that window. The library and history page through 20 records at a time.

An editor supplies public metadata and one or more of Public, Member, Insider and Creator sections. The restricted text format uses one block per line. The toolbar inserts headings, bullets, quotations and links. Raw HTML and arbitrary media sources are rejected. Public metadata includes title, summary, author, byline details, related slugs and search/social copy. Keep sensitive details in protected sections. The summary is the only article copy visible without a grant when the public body is empty.

| Section | Exact resource with action `read` |
| --- | --- |
| Member | release.member.access |
| Insider | release.premium.access |
| Creator | creator.studio.access |

The test provider issues cumulative grants. The real decision checks each one independently using CRY-290, the authenticated profile and its RLS-scoped grants. Wildcards, expired grants, a tier label, an operator cookie and the member sandbox never unlock a section. These local mappings follow the packaging document. Production issuance and cumulative benefit assignment depend on CRY-533. There is no payment change.

The reader selects only the active revision and checks governance before projecting sections. Related slugs are public references. Public images and the audio sample can appear only in a public section. The two protected IDs map to fixed files in the local evidence folder. Their bytes require an accessible section on the current active revision or an authorized operator preview. The reader media route verifies slug, revision and asset membership on every request. A private response cannot be shared through the Next image optimizer. No new uploads, provider, transcoding or paid storage. Artwork is selected from existing references. Unapproved footage, documents, unrestricted links as protected assets and general asset ingestion remain outside this test.

## Place in the site

Robert approved Master Control as a page under My Home on December 23, 2026. It has the site header with Home active, and the My Home section navigation: Overview, Creator Studio, Master Control. There is no new top-level route.

Its own pages (Overview, Stories, Assets, Publishing queue, Social posts, Releases, History, Connections) use the shared third navigation row, the same one Arcade, Music and Video use, and the shared fold-out menu on phones. Buttons and headings use the site classes `.button`, `.button.secondary`, `.home-primary-cta` and `.section-title`. Do not add page-level replacements for these.

- **Who sees it.** The reader site shows the Master Control tile only when the signed-in account is an active operator with `account:inspect`, checked on the server for each page. An operator without an editorial grant can still see the tile, but the workspace refuses them. My Home shows the section navigation only to creators and operators. Everyone else sees My Home as before.
- **What did not change.** Master Control keeps its own address (`127.0.0.1`), authenticator step, 15-minute session, strict cookies, content security policy and CSRF checks. It never runs in production, where the tile is not rendered. The tile grants nothing.
- **Header isolation.** The operator address uses its own copy of the site header, with plain links back to the reader site. It loads no analytics, player or member session.
- **Arriving from the site.** The browser treats the reader site and the operator address as different sites and withholds the strict cookies on that first request. The middleware reloads once from the operator address, so tabs already open keep working.

Opening Master Control on the live site needs a replacement for the separate address and a security review.

## Master Control pages

- **Overview** puts decisions first, then new creator submissions (longest wait first), then what is live.
- **Stories** replaces the separate Communications and Content pages. Creator submissions are labeled, and a filter separates them from studio stories.
- **Publishing queue** starts with stories from creators.
- **Releases** reads the site’s release records from `src/lib/releases.ts`, with rights, visibility, publication state and review note. It changes nothing.
- **History** filters by title, action and result.
- **Connections** is a written record, not a live check. Jira, Confluence, X and Facebook are not connected. Membership and audience figures have no source, so none are shown.

## Projects, assets and collections

Robert approved this storage design on December 24, 2026, for local use ([CRY-535](https://crypticdesign.atlassian.net/browse/CRY-535)). The tables are in `202612240001_creator_library.sql`, which needs the editorial migration first. It replaces four small functions there, so a story can carry creator assets and readers get only cleared ones.

- **Private by default.** The studio cannot list, open or download a version until its creator submits it. Other creators never can.
- **Permanent.** Assets keep one ID. Versions, files, sources and history cannot be changed or deleted, and database triggers enforce that. Losing access locks the library and removes nothing. Projects and collections are archived, not deleted.
- **Four separate decisions** belong to one version: rights, review, canon and publication. Each needs a reason and is recorded in History. Clearing for readers needs verified rights and an approved review, but never makes those decisions. Review and rights need `review`, canon needs `approve`, publication needs `publish`.
- **Details before review.** Title, description, credit, origin, rights owner, license and proof are required. AI-assisted and generated work must name its tools and sources. Audio and video need a transcript.
- **Stories.** A creator adds an exact version of an image, audio or video. Submitting the story submits its private assets in the same transaction, or neither. A story cannot be approved, committed or published until every asset in it is cleared. Withdrawing an asset removes it from the live story at once.
- **Files.** `CREATOR_FILES_DIR` is an absolute private folder. It is ignored in production. Uploads arrive in 4 MB parts, up to 50 MB a file and 1 GB a creator. Both the extension and the content must match a known type. SVG and HTML are refused because they can run code. Pictures shown on a page are smaller copies without location or camera data. Originals are only downloaded. Files are named by their SHA-256.
- **With media stores.** When both stores below are set up, creator files go to their private buckets instead of the folder. The browser sends each part straight to storage with a link that fixes its size. Downloads and playback use private links that expire.
- Master Control does not play or open files. It shows pictures and downloads the rest, which keeps its strict content policy unchanged.

## Media storage and studio video

Robert approved this plan on December 25, 2026, and asked for no dependence on YouTube or similar hosts, because they can throttle or disrupt distribution. Building it locally is approved. Accounts, billing, DNS, secrets and deployment are not.

- **Two full copies.** Every file is saved to two S3-compatible services from separate companies: Cloudflare R2 as the main store and Backblaze B2 as the second. Storage stays off unless both are complete. One copy alone is never treated as safe.
- **Outages.** The server checks each store and reads from the one that answers. The player has the address of both copies and continues from the same moment if one stops. `MEDIA_ACTIVE_STORE=backup` prefers the second store. Connections shows both stores, finds files with only one good copy and copies the missing ones.
- **Public and private.** Each store has a public and a private bucket. Members-only video is never placed in the public one. The server checks the reader’s access to the story, then writes a playlist with private links that last 6 hours. Someone with access could still share a link until it expires, or record their screen. There is no DRM.
- **Preparing a video.** Put the video in `MEDIA_INBOX_DIR` with a `.vtt` or `.srt` file of the same name, then use Studio videos under Assets. FFmpeg makes up to three levels (1080p, 720p, 480p), a preview picture, clean captions and a transcript. Videos can be up to 2 hours long. HDR files are refused. The original is never changed, uploaded or deleted. Keep it, because every online copy can be made again from it.
- **Player.** `VideoPlayer` loads only the picture until someone presses play. It keeps their place, offers captions, quality and a transcript, and pauses the site’s music. It uses hls.js (Apache 2.0), served from our own site. iPhones use their built-in player.
- **Deleting.** A video in a published story can’t be deleted. Deleting needs both stores to answer, or a copy could return.

**Before going online:** use separate keys that reach only these buckets. Allow `GET`, `HEAD` and `PUT` from `https://crypticdesign.net` in the CORS rules of the private buckets, and `GET` and `HEAD` in the public ones, with the `Range` header. Delete unfinished `uploads/` after one day. R2 serves a custom address only from a domain that Cloudflare manages, and `crypticdesign.net` uses GoDaddy DNS. Either register a separate media domain at Cloudflare or move the site’s DNS there. Give the B2 public bucket its own address. Set both B2 buckets to keep only the latest version of each file. Otherwise a deleted file is only hidden, and it can still be downloaded by its file ID. Do not send B2 video through Cloudflare’s standard network, because its terms restrict video stored elsewhere. Then set these in Netlify, never in the code:

`MEDIA_PRIMARY_` and `MEDIA_BACKUP_` followed by `ENDPOINT`, `REGION`, `KEY_ID`, `SECRET`, `PUBLIC_BUCKET` and `PRIVATE_BUCKET`, plus `NEXT_PUBLIC_MEDIA_PRIMARY_URL` and `NEXT_PUBLIC_MEDIA_BACKUP_URL`. For the live site alone, the two public addresses are enough to play public stories. Creator files stay off in production until they are approved separately.

**Keys on the studio laptop.** `scripts/media-keys.ps1` opens a private window for the R2 and B2 keys. Windows encrypts them for that Windows account, outside the repository. **Save and test** then runs `scripts/media-check.mjs`, which saves, reads, protects and deletes small test files in each store with the site’s own code, then reads a sample video with the main store switched off. It never prints a key. The buckets are `cryptic-design-media` and `cryptic-design-private` in R2, and `cryptic-design-media-backup` and `cryptic-design-private-backup` in B2 (`us-east-005`).

## Stories for the live site

Releases has a list of public stories. **Publish to the site** writes the Public section, title, summary, credits and files of the published revision to public media storage: `stories/list.json` for the words and `stories/{slug}/` for pictures and sound. Nothing goes into the code or GitHub. Nothing else is copied, and publishing stops if a protected line also appears in the public part. The site reads the list at most once a minute, so a change shows in about a minute, at `/releases/{slug}`, in its chosen placements and in the sitemap. No site release, database or key is needed on the live site. It only knows the two public addresses.

**Take down** removes the story and deletes its pictures and sound from both stores. A browser may keep a picture for up to an hour. Studio videos stay in storage until they are deleted under Assets. Unpublishing in Master Control doesn’t take a story off the live site, so Releases marks it as **Needs taking down**.

Both stores must accept each change. If one store is down, visitors get the list from the other. If both are down, listings show the last list the server had, or no stories. Anyone who holds the storage keys can change what the site shows, so treat them like a site password. With test stores, publishing changes only the copy on this computer. `tests/live-stories.e2e.mjs` proves all of this on a finished production build.

The repository is public, and removing a story later does not remove it from the history.

## Social posts

As the studio, Robert wants to post public stories to sites such as X and Facebook, so people there can find them and come back to CrypticDesign.net to read them (December 23, 2026). The site stays the source. X and Facebook receive a link and text.

- **What can be posted.** A published story whose live revision has a Public section, or a site release that is public. Protected sections, provenance and studio fields are never sent to this page. The database enforces this again when a post is saved.
- **Posting is by hand.** X opens with the text and link filled in through its documented [web intent](https://docs.x.com/x-for-websites/post-button/guides/web-intent). Facebook does not allow prefilled text, so that post is copied and pasted. This workspace has no account access and contacts neither site.
- **Prepared posts.** Words save as you type, one post per site for each story or release. Approving locks the exact words. **Edit again** unlocks them. If the story is published again, its approved posts ask for a second look. Anyone who can write can prepare a post. Only a publisher can approve one, record its link or change its time after approval.
- **Threads.** X takes up to nine replies. Facebook takes a first comment. The story link can go in the first post or the last part. After the first X link is saved, each reply opens under it.
- **Checks before approval.** The server refuses words that are too long, unfinished or already posted on that site, and any sentence from a protected section. Hashtag, capital and extra link notes are advice only.
- **Calendar.** Times follow the clock in Austin. Drag a post to another day or change its time in the editor. **Download calendar reminders** saves a file with the exact words for a phone or desktop calendar. Nothing posts by itself.
- **Pictures.** Public pictures and video stills can be downloaded as wide, square or tall files, without location or camera data, with their descriptions ready to copy.
- **Counting visits.** This optional setting adds campaign names to the link that the site’s analytics already reads. It does not identify anyone.
- **Storage.** `202612250001_social_plans.sql` adds one table and one function. Its rollback refuses once any post has been prepared.
- **Locked until live.** Links point to `https://crypticdesign.net/releases/{slug}`, or to the product page for a release that lives there, such as the Vertical Slice. The server asks that page for a normal response first, and the posting buttons stay locked if it is missing or cannot be checked. Stories published in this local workspace are not on the live site, so they stay locked until live publishing exists. `EDITORIAL_SHARE_ORIGIN` can replace the address for tests, with a loopback address only.
- **Record.** Saving needs the `publish` capability and the link to a single post. Tracking parts are dropped and a link can be saved once. A release without a property needs `publish` on any property. History records each saved or removed post.
- **Reminders.** If a story is unpublished or loses its Public section, its posts appear under Posts to remove, on this page and on Overview. A post about an older revision is flagged for a check. Marking a post as removed changes the record only.

Automatic posting needs developer accounts, credentials storage and Robert’s separate approval.

## Local operator workflow

The operator route is `/internal/account-administration/master-control` on 127.0.0.1. Readers use localhost on the same port. CRY-400 middleware isolates these hosts and excludes public navigation, players and analytics on the operator host. An anonymous request sees at most the sign-in gate. The feature requires non-production mode, `EDITORIAL_LOCAL_ENABLED=true`, a database on this computer or the one online project named in `EDITORIAL_HOSTED_PROJECT`, the existing operator BFF and session issuance settings and a verified operator. Configure existing Supabase variables through the approved local secret workflow only. A real operator needs a verified Auth session, recent TOTP, an active principal with `account:inspect`, an unexpired bound session and property-specific editorial grants. The sign-in form posts to `/api/operator/sign-in`, which exists only on 127.0.0.1 in development. It uses the server key because the public human check can’t run at that address, and it refuses anyone who isn’t an active operator. An operator without an authenticator adds one on the same screen. No account, default operator, test credential or subscription is provisioned by the migration.

1. Open Stories and choose Write a story. Save a draft with title and slug before leaving. Unsaved recovery is encrypted in the current tab, bound to the operator session, item and working version. It expires with the session. A durable draft is stored only on explicit save.
2. Select destinations and sections. Add media from the governed list. Preview each placement and cumulative audience. The preview uses the listing and article components inside the operator page, with desktop and narrow widths. It does not load a whole authenticated page or change actual entitlements. Studio videos play in the preview from private storage, in small pieces, through the signed-in operator route (`action=video_file`), so the operator CSP allows `media-src blob:` and nothing else. Audio stays off in the preview: use its transcript and check playback on the authorized reader. **Placing pictures and videos:** a line holding only `[Media 1]` shows the first media item there; “Place at the cursor” writes it. Media without a line follows the text. A line can only name media from its own audience section. Listing cards show the first public picture or video. “Open full-page preview” shows the story at reading size.
3. Resolve validation, save and submit for review. An approver approves the exact working version, then commits an immutable revision. A publisher explicitly confirms the numbered revision. Changes require reasons. Review, approval, commitment and publication are separate commands. Commit never invokes Git.
4. Revise without disturbing the live record. Uncheck a placement and republish an approved replacement to remove only that association. Unpublish to remove all placements. Archive only offline. Inspect any saved revision and restore it into a draft. Commit again after review to create a new revision. The original evidence remains immutable. Restoring replaces the current working copy, so commit any changes worth retaining first.

`GET /api/operator/editorial` supports list, get, history, failures and governed preview media. The POST handler admits a closed command set. The service role submits actor and session from the verified boundary, never from form input. Each property needs read permission. Author covers save, revise and restore. Review covers submission. Approve covers approval and commit. Publish covers promotion, unpublish and archive. Media covers changes to media references. Membership, moderation and system administration remain separate. The transaction locks grants and item state, verifies version, permissions and active session, and records the request ID and result. Stale edits return a conflict. A repeated request ID cannot double-apply. Malformed transport or unauthenticated requests are rejected before the editorial log. Authorized business failures appear in the queue. The rate threshold is 60 changes per actor per minute.

## Creator Studio

Robert approved the creator page as **Creator Studio**, a contextual page under My Home, on December 23, 2026. Master Control names the operator workspace, which is the third page in the same navigation. The address stays `/creator-tools/master-control`, and no top-level route is added. It uses the shared section navigation under Home, with Overview and Creator Studio, plus Master Control for operators. This is a first slice of [Creator Studio](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/478674945) toward [CRY-534](https://crypticdesign.atlassian.net/browse/CRY-534). It has no projects, assets, generation or compute. The placement is recorded in the [sitemap](https://crypticdesign.atlassian.net/wiki/spaces/TEAM/pages/434667532) and on CRY-534 as of December 23, 2026.

Members with `creator.studio.access` open it on the public host. Signed-in members without it see what Creator Studio is and that their account doesn’t include it. The page makes no upgrade offer because tier access is undecided (CRY-533). Signed-out visitors get a 404. Creators write Singularis stories only. Clearance, canon, featured placement, media and search copy stay with the studio, and the shared contract, the API and the database each reject a proposal that sets them.

Creator Studio has six pages in the shared third navigation row. **Overview** shows the work to continue, the count in each state and recent submissions. **Stories** lists everything with title search and a status filter. **Reviews** lists what was submitted, the decision and the studio’s note. **Projects**, **Assets** and **Collections** hold creator work, described below. Without a private file folder they show what they will do and are marked “Not available yet”.

1. Drafts are private to the member. Operators cannot see one before it is submitted. The database checks the grants again on every command.
2. Submitting also needs `creator.review.submit`. The writer confirms first, then keeps a dated receipt with the submitted title. The story joins the operator workflow as a draft, and nothing is published by submitting it.
3. The studio can edit its copy, publish it, **send it back** or **decline** it. Both replies need the `review` capability, a confirmation and a note of 5 to 1000 characters that the creator reads. Sending back is possible only before the first commit. It returns the version the creator submitted, never the studio’s edits, and makes the story private again. The creator revises and resubmits, which clears the note. Declining archives the story and can be undone by restoring it. The creator sees one of five states: Private draft, With the studio, Changes requested, Published, Not accepted. Internal reasons, versions and edits are never sent to the creator.
4. Unsaved writing is encrypted in the current tab under a key bound to the member and sign-in, as in the operator composer.
5. A save from an older copy returns a conflict and leaves the writing on screen. If access ends or another account signs in, saving stops.

**Production switch.** Creator Studio is off in every production build, including Netlify deploy previews, unless `CREATOR_STUDIO_ENABLED` is exactly `true`. While it is off, the page and API return 404 to everyone and the links to it are hidden. The switch grants nothing: members still need the creator entitlement, and the migration must be applied first. Turning it on is Robert’s decision. The operator workspace has no such switch and never runs in production.

## Verification and recovery

From the worktree, use the existing lockfile, Node 22, Playwright Chromium, PowerShell 7 and PostgreSQL 18 command-line tools. Run `npm test`, `npx tsc --noEmit`, `npm run lint` and `npm run build`. For the isolated workflow use a separate PowerShell process.

```powershell
$env:EDITORIAL_CAPTURE_DIR = (Resolve-Path '..\..\Singularis - Documents\Build\Evidence-v10').Path
pwsh -NoProfile -File scripts/qa-editorial.ps1
```

The evidence folder is optional for text-only testing. The media run uses `SIN_IMG_Halcyon-ShieldPulse_v10.jpg`. The local copy of `SIN_BLD_VerticalSlice-Shmup_v10.html` around lines 1728–1757 supplies the timing and outward contact details. Test copy and metadata are WORKING. No changes to the franchise release schedule, canon, or disclosure authority.

The harness creates a fresh password-protected cluster on 127.0.0.1 port 56432, applies the two existing operator migrations with minimal Auth and Character schema stubs, tests rollback on an empty installation and reapplies the editorial migration. A test-only HTTP provider verifies synthetic sessions and supplies profile and grant rows. It calls actual PostgreSQL functions under the service role. Chromium uses port 3375, the real site, operator session endpoint, API and reader. Screenshots go to ignored `qa-screens/editorial`. The harness stops the server and cluster and retains the local test database under ignored `.data`. No hosted database or production credentials are required.

The rollback in `supabase/rollback` refuses an installation with data. Disable the feature first. For a populated installation preserve records, restrict RPC execution and verify a full backup on an isolated restore before planning a recovery migration. A local rehearsal on December 22, 2026 restored two test items, four revisions and 29 events. The rollback refused the populated copy. This does not verify hosted backup policy.

## Remaining release gates

Robert owns formal terminology, visual acceptance, production migration approval, operator provisioning and any external changes. Confirm the local registry with the primary initiative, complete CRY-331 and CRY-533 integration, verify a real MFA session and grants on an approved isolated provider, review RLS, capture approved media and narrative evidence, and test production-equivalent origin, cache and recovery controls before enabling shared publication. Scheduling, live telemetry imports and new services stay off.

## Local evidence · December 22, 2026

| Check | Observed result |
| --- | --- |
| Repository | 526 tests passed. TypeScript, ESLint and the optimized Next.js production build passed, including 76 of 76 static pages. |
| Local production smoke test | Home, Community, Singularis, filtered Video and Music, and the existing Overture release returned 200. The administrative page, editorial API, media and test release returned 404. The Singularis navigation check passed at 390, 768 and 1440 pixels with keyboard opening on compact layouts. |
| PostgreSQL 18.4 | Role restrictions, stale versions, duplicate slugs, media permission, explicit confirmation, immutability, revocation and rollback passed twice in the fresh harness. |
| Operator origin | The public hostname could not reach the workspace. Unsigned requests, Creator session issuance, invalid CSRF, an ungranted property, unsafe draft input and early publication were rejected. |
| Development Diary | Building the Halcyon recovered after reload, saved, entered review, was approved, committed and promoted in a local test. Six destinations × four preview audiences were checked. |
| Delivery | All four reader responses were checked for protected strings in the returned HTML and serialized state. The gameplay image returned 404 publicly and 200 with a matching entitlement. The authenticated home listing remained absent on signed-out Home. |
| Revision 2 | A first run exposed stale Community output after placement removal. Explicit no-store Supabase requests and disabling the development server component refresh cache for this feature corrected it. Two subsequent runs verified Community removal and continued Singularis delivery. |
| Recovery | Unpublishing returned 404 for the article and media. Republishing restored access. The article was then unpublished, archived and restored from revision 1 into a draft. Concurrent saves returned one success and one conflict. An identical retry produced the original status. |
| Browser | Chromium checked search, queue, history and the article lifecycle. The overview, composer, published view, queue and history returned zero automated axe WCAG A/AA violations in tested states, including composer widths 390, 768 and 1440. Manual accessibility review remains open. |

### Creator Studio · December 23, 2026

| Check | Observed result |
| --- | --- |
| Creator browser test | `tests/editorial-creator.e2e.mjs` passed on PostgreSQL 18 on Windows through `scripts/qa-editorial.ps1`, and on PostgreSQL 16 in an isolated Linux container. It covers the access explanation, access refusal, tab recovery, saving, preview, conflicts, isolation between creators, submission and revocation. Nine tested states had no automated axe WCAG A/AA violations, including the editor at 390, 768 and 1440 pixels. |
| Production switch | A production build was tested with the switch unset, set to `1` and set to `true`, as a visitor, an ordinary member and a creator. Only `true` opened Creator Studio, and only for the creator. |
| Operator browser test | Passed after the creator changes, including the local v10 captures. |

No human TOTP, deployed environment, commercial subscription, production grant, live media clearance, audio/video playback or production publication was tested. The test provider establishes synthetic MFA claims outside the application. The real session endpoint performs the checks. No test provider is imported by application code.
