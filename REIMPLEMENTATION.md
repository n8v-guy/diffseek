# Reimplementing DiffSeek from first principles

## Guiding principles

Make observation, classification, projection, viewed commands, and preference
writes idempotent. Skip work when the page or store already has the desired
state.

Prefer the smallest change that works. Minimize DOM writes and network requests.
Compare the desired plan with the last applied plan and write only what changed
or what GitHub replaced.

Use pure functions for policy, with data in and data out. Keep observation,
policy, and effects separate. Put effects at the edges in page, network, and
storage adapters and thin extension entry points.

## Review boundary and session

DiffSeek helps reviewers find relevant files and mark groups of files viewed
in GitHub's Files changed view. GitHub owns file membership and order, diff
content, viewed state, and the native Viewed action. DiffSeek owns labels,
filter selection, visibility, aggregate progress, and its own controls. It
uses the reviewer's GitHub session and has no review backend.

Identify a review by repository and pull number from the current route. On
signed-in pages, redirect the classic `/files` route to the modern changes view
before starting. Set the `new_files_changed=true` attempt marker and preserve
the original diff hash. Leave the classic page alone if it carries that marker.
On navigation, stop the old session and cancel its observers and actions.
Guard pending metadata results and cache writes with the owning session's
generation so late results cannot update another review. Discard session
state on stop. Cached metadata and saved preferences have their own lifetimes.

## Page observation and review catalog

Read each file's path, status, and diff anchor from the tree in GitHub's order.
Join the row to a diff region only when the anchor identifies exactly one
region after excluding regions whose ARIA label starts with `Loading `.
Use the same join for renames. Read viewed and collapse capabilities, GitHub's
owner tooltip, and its generated notice from the joined region. A uniquely
matched generated Load Diff placeholder can be classified and filtered before
its diff body loads, and its native Viewed control works if present. Keep the
file in the catalog without native capabilities when there is no unique match.
Malformed or incomplete rows stay visible and native.

Keep GitHub selectors in the page adapter. Return normalized facts and
functions that re-find the current row, region, and Viewed button, since
GitHub can replace them while streaming or applying an action.

Keep a path-keyed catalog for the session across temporarily missing panels or
empty rescans. Retain labels, known owners, and any generated notice already
seen. Retain viewed state when the control is absent and refresh it when the
control returns. Refresh capabilities from the current page. Reclassify when
paths, statuses, owners, generated notices, or metadata change. A panel remount
alone leaves classification intact.

## Repository metadata

Use cached or bundled metadata for the first paint and update labels as reads
finish. Overlay the pull's changed metadata files on the branch copy. Each
changed file replaces its branch counterpart in full, and a deletion removes
it. Read only changed metadata paths from the pull's resolved head, even if
the branch read fails. A failed pull read leaves the branch result in use.

Use one authenticated GitHub code search to list default-branch
`.gitattributes` and CODEOWNERS paths with blob IDs. Fetch only the chosen
CODEOWNERS and attributes ancestral to observed paths. If the overlay deletes
the chosen CODEOWNERS, choose the next known location and fetch its text from
the base branch if needed. Cache texts by path and blob. A streamed path can
require another known ancestor even with a fresh listing. Cache a signed-in
empty search as an empty listing. Treat sign-out, HTTP errors, malformed JSON,
search errors, and excess pages as failures.

Keep the existing listing on failure. With no cached listing, probe the root
attributes and all three CODEOWNERS locations together. Use those four probes
at the base branch for a non-default base, since GitHub derives ownership from
the base. The probes cover only those locations.

Key branch metadata by repository and base branch, and the overlay by pull
number within that cache. Keep the branch listing fresh for seven days and the
pull overlay for two. Reuse a fresh overlay's head and files, including
deletions. Check the head before filling a newly streamed metadata path. If
unchanged, fetch only missing paths and keep the original timestamp. At a new
head, read all current diff metadata paths. Serve a due copy immediately and
reread it after three seconds without a native page change. A successful quiet
reread renews a due overlay's timestamp. Reuse cached bodies if the head is
unchanged. Another quiet reread requires a native page change. On failure,
keep the previous text and timestamp. Retry a failed lookup once, then wait
for the next quiet reread.

Route content script reads through the service worker. The extension needs
the `storage` permission and host access to GitHub and its raw-file domain.
Take a repository for metadata search, a repository and pull number for head
lookup, and a repository, ref, and path for raw files. Validate repository,
ref, and path at that boundary and construct raw requests there.

## Labels and rule precedence

Compose independent label sources for owner, group, format, generated, and
change status. Add `viewed=true` for a viewed file. Read change status from the
tree as added, deleted, renamed, or modified.

Use the first available CODEOWNERS file in order of precedence.
`.github/CODEOWNERS` comes first, then root `CODEOWNERS`, then
`docs/CODEOWNERS`. The last matching rule wins, including a rule with no
owners. Use GitHub's owner tooltip when no rule matches. Keep multiple owners
as values of one file's owner facet.

Apply nested `.gitattributes` from ancestor directories in order. Interpret
only `group`, `linguist-language`, and `linguist-generated`. Assignments can
set, unset, or reset a value, and later matching assignments win. Use only
repository rules if any of them sets, unsets, or resets `group` or
`linguist-language`. Otherwise apply the bundled rules first, then the
repository rules. Use the extension for an unmatched format.

Bundled basename patterns and directory names match at any depth. Directory
rules apply to descendants. Patterns shown with a slash start at the root.
Apply the group rules in the order below.

- Format aliases use filename suffixes. TypeScript covers `.ts` and `.tsx`,
  JavaScript `.js`, `.jsx`, `.mjs`, and `.cjs`, C/C++ `.c`, `.cc`, `.cpp`,
  `.h`, and `.hpp`, Kotlin `.kt` and `.kts`, and CSS `.css` and `.scss`.
- Docs covers `docs/**`, `*.md`, and `*.mdx`.
- Config covers `config` directories, `.github/**`, and basenames matching
  `*.config.*`, `tsconfig*.json`, `.eslintrc.*`, `package.json`,
  `pyproject.toml`, `requirements*.txt`, `go.mod`, `Cargo.toml`, `pom.xml`,
  `*.gradle`, `*.gradle.kts`, `composer.json`, `Gemfile`, `pubspec.yaml`,
  `*.csproj`, `*.sln`, `CMakeLists.txt`, or `Makefile`.
- Tests covers `test`, `tests`, `spec`, `__tests__`, `e2e`, `androidTest`, and
  `*Tests` directories, and basenames matching `*.test.*`, `*.spec.*`,
  `*.e2e.*`, `*_test.go`, `test_*.py`, or `*_test.py`.
- Snapshots clear the group and are generated. They match `*.snap` or are in
  `__snapshots__` directories.
- Generated also covers `node_modules`, `vendor`, `dist`, `coverage`,
  `generated`, `__generated__`, `target`, `third_party`, and `.next` directories,
  and basenames matching `*.min.js`, `*.min.css`, `package-lock.json`,
  `yarn.lock`, `pnpm-lock.yaml`, `poetry.lock`, `composer.lock`, `Gemfile.lock`,
  `Cargo.lock`, `go.sum`, `pubspec.lock`, `*.g.dart`, or `*.freezed.dart`.

A file is generated if the effective rules mark it generated or GitHub has
shown its generated notice. Identify it by the GitHub help link about
customizing how changed files appear on GitHub. The link's parent is outside
the diff header and sits beside the native Load Diff button. Its trimmed text
starts with “Some generated files are not rendered by default”. Retain the
notice after the diff loads.

Match paths case-sensitively. Support `*` and `?` within a segment, `**` across
segments, and `**/` for optional ancestor directories. A CODEOWNERS pattern
without a slash matches a name at any depth. A leading or internal slash
anchors it to the root. A trailing slash includes descendants, as does a
pattern with an internal slash and a literal final segment. Ignore CODEOWNERS
negation and character classes.
Attribute patterns without a slash match names throughout their directory
tree. Patterns with a slash are relative to the attributes file's directory.
Preserve spaces in patterns and values when double-quoted or backslash-escaped.
Skip negated attribute patterns and macro declarations.

Keep the fallback values `No owner`, `No groups`, and `No extension` in the
labels. Keep excluded values among the menu choices so the reviewer can clear
them even when they are absent from the catalog. Omit a facet when its only
menu value is its fallback. Sort values by name, with fallbacks last. In
Formats, sort `linguist-language` labels, including bundled aliases, before
extension labels.

## Filter and viewed projection

Store selection as excluded values per facet. A file fails the label predicate
when any facet has at least one value on that file and every one of those
values is excluded. This gives OR within a facet and AND across facets. A
file with two owners passes the owner filter while either remains included.

Use one pure projection for tree and diff visibility, menu counts, and viewed
indicators and actions. Keep GitHub's file order. For each menu row, count all
files with its label and count as visible only those that pass the label
predicate. Derive the markable count, viewed count, and action paths from that
row's viewed scope.

- A menu category includes every markable file in the category, regardless of
  filters. Its badge still reads visible over total.
- A folder includes markable descendants that pass all active filters except
  the Viewed hiding rule.
- An individual file's scope is that file when it has a native Viewed control.

Files without a native Viewed control contribute to row totals and stay outside
viewed scopes. Derive the circle and its action from the same scope. The circle
is empty when none are viewed, partial when some are viewed, and filled when
all are viewed. Clicking an empty or partial circle marks only unread files.
Clicking a filled circle unmarks all files in scope.

## Page and menu presentation

Hide filtered tree rows, their diff regions, and empty folders with
`data-diffseek-filtered-out` and CSS `display: none !important`. Keep rows and
their ancestors visible if the row is unavailable or has no unique eligible
diff region, even when its labels fail the filter. Leave GitHub's collapse
controls untouched so reviewer collapses stay intact. A filter click preserves
the route and URL hash and issues no scroll command. Hiding panels can shift
the browser's scroll offset. If the file tree disappears, restore native
presentation so filtered diff panels become reachable. Show an unavailable
status if exclusions are active. On teardown, remove the attribute even from
detached nodes.

Draw circles with CSS at the corners of GitHub's existing tree icon wrappers
to preserve the React-owned structure. Delegate the viewed click within the
icon wrapper and leave the rest of the row to GitHub's navigation. Give each
circle an accessible name. Use an outline with `aria-pressed="false"` for
empty, an off-center disc in a ring with `aria-pressed="mixed"` for partial,
and a solid circle with a check and `aria-pressed="true"` for filled.

Clear active native filters before hiding GitHub's menu rows. Restore those
rows on teardown. Use GitHub's screen-height overlay as the sole scroll
container. Match its light, dark, and automatic themes.

Start the menu with Viewed files, even at zero. Show Generated files next when
generated files exist, followed by Owners, Groups, Formats, and Change status
in that order when they have values. Show `…` for counts until the first
metadata read settles. When a row has a viewed action, its count badge and
circle invoke the same command. Otherwise show its count as plain text.

Use a check for inclusion, no mark for exclusion, and a dash for an
extension-wide hidden default. Give the remembered rows a tooltip and
accessible label with the current and next cycle step. Show the separate
auto-view switch as pressed when enabled. Disable the generated row's
controls only when auto-view work is ready to queue or in flight.

In sections with multiple values, offer “only” to include one value. In
sections with exclusions, offer “all” to include every value. Each shortcut
affects only its facet. Make both available on hover and keyboard focus,
and keep focus on the corresponding control when the menu updates. Arrow
keys move through enabled menu buttons. Home and End reach the first and last.

Keep the menu's Reset filters space reserved when there are no review-scoped
exclusions, with the control invisible and outside keyboard order. Insert the
bare reset icon as a persistent sibling in GitHub's wrapper when restoring a
saved review or when the owned menu closes. Center it on the filter button's
top-right corner, out of the toolbar's flow. CSS shows it while the file tree
is present, review-scoped exclusions exist, and the trigger is closed.

## Native viewed commands and notifications

Queue viewed commands in invocation order. Before each file, re-find its
current Viewed button and skip the click if the desired state already holds.
After a click, wait for GitHub's observed ARIA state change, with a failure
guard for an ignored click. A reviewer's native click invalidates queued
commands for that file. Stop the queue with the session. Report a failed
action and leave any retry to the reviewer.

After metadata settles, auto-view attempts to mark each unread generated file
once per enable period using the same queue. Turning auto-view off clears
attempts, so turning it back on can mark a previously attempted file that is
now unread. An unattempted unread file stays pending until its native Viewed
control appears.

Announce short, generic messages for viewed actions and preference changes in
a polite live region. Omit repository paths and counts. Show progress for a
folder or category action, even for one file, and replace it with the result.
Show only the result for an individual-file action. While auto-view is enabled,
keep an existing progress notice until metadata has settled, no batch is
running, and every known generated file is viewed or has been attempted.
Start a new notice when a newly discovered file queues work after completion.
For partial or full failure, give a short retry prompt and leave the native
controls to show which files remain unread.

Keep a finished message up for a minimum interval. After that interval, dismiss
it on the reviewer's next click, key press, or wheel scroll. A newer message
replaces it. A click on the message itself dismisses it immediately.

## Reconciliation

Schedule reconciliation from events. Queue reviewer input, viewed and collapse
ARIA changes, menu changes, and tree replacement for the next task. Coalesce
streamed structural changes and metadata updates on the next animation frame.
Ignore diff-body noise and DiffSeek's own writes. Defer mutation reconciliation
during an auto-view batch until it ends.

Track separate keys for tree structure, region structure, and classification.
Use them to refresh capabilities on remount without reparsing metadata. Apply
the page and menu portions of the pure plan independently so replaced nodes
receive the current presentation and an unchanged owned menu keeps its DOM.

## Preference lifetimes

With no saved defaults, hide viewed and generated files and auto-view
generated files. Honor any saved record, including an empty one, and leave
storage untouched on read.

The Viewed files and Generated files filter controls cycle from Show now to
Hide now to Always hide and back to Show now. The fresh implicit always-hide
state advances to Show now on its first click. Hide now applies to the current
review. Always hide is an extension-wide default in local storage, as is the
separate generated auto-view setting. Toggling auto-view leaves filter
selection unchanged.

Store review-scoped exclusions in the tab's session storage, keyed by review.
Restore them on reload or return. A fresh tab starts from defaults. Reset
clears only the review-scoped exclusions.

## Construction and verification

1. Build observation and the session lifecycle. Use recorded fixtures for
   missing, duplicate, renamed, streamed, and replaced diff regions.
2. Implement metadata parsing, listing, overlay, freshness, and generation
   guards with pure functions or injected effects. Verify that changed
   metadata updates labels without a reload and that stale results are dropped.
3. Build labels, the ancestor index, the filter predicate, and the projection.
   Verify multi-owner matching and category, folder, and individual viewed
   scopes.
4. Render from the projection. Verify tree and diff agreement, native filter
   clearing, focus, unavailable rows, and restoration of nodes and styles on
   teardown.
5. Add queued native commands and auto-view. Verify observed confirmation,
   control replacement, cancellation, ignored clicks, and pending files.
6. Add mutation classification and plan comparison. Use fixture browser flows
   and live review performance checks to detect GitHub markup drift and
   unwanted tree redraws.
