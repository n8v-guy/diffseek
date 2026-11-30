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

Start a session only on a repository's numeric pull request `/changes` route,
with an optional trailing slash. On the classic `/files` route, replace the
history entry with the changes route, the query `new_files_changed=true`, and
the original diff hash. Skip the redirect if the marker is already true or
GitHub's user-login metadata is explicitly empty. On in-page navigation, keep
the session for the same review. Stop it and cancel its observers and actions
when leaving the review or when the extension is invalidated. Guard pending
metadata results and cache writes with the owning session's generation so late
results cannot update another review. Discard session state on stop. Cached
metadata and saved preferences have their own lifetimes.

## Page observation and review catalog

Read the File Tree in GitHub's order. Take the path from the tree item's ID,
the status from its change icon, and the `#diff-` anchor with a nonempty suffix
from its own link. A folder cannot inherit a child's link. Join the row to a
diff region only when the anchor identifies exactly one region after excluding
regions whose ARIA label starts with `Loading `. Use the same join for renames.
Read viewed and collapse capabilities, GitHub's owner tooltip, and its
generated notice from the joined region. Find the Viewed and collapse
controls inside that region's file-header wrapper marked
`data-diff-header-wrapper="true"`.

Accept a Viewed button in that wrapper only when its direct or referenced
accessible name is `Viewed` with `aria-pressed="true"` or `Not Viewed` with
`aria-pressed="false"`. Accept a collapse control there when its accessible
name is `Collapse file` or `Expand file`, or when it contains
`octicon-chevron-down` (collapse) or `octicon-chevron-right` (expand). A uniquely
matched generated Load Diff placeholder can be classified and filtered before
its diff body loads, and its native Viewed control works if present. Keep the
file in the catalog without native capabilities when there is no unique match.
Malformed or incomplete rows stay visible and native.

Keep GitHub selectors in the page adapter. Return normalized facts and
functions that re-find the current row, region, and Viewed button, since
GitHub can replace them while streaming or applying an action.

Keep a path-keyed catalog for the session across temporarily missing panels or
empty rescans. Keep known descendants when a collapsed folder unmounts its
rows. They still count and their remaining panels can still be marked. For a
known path with no current tree record, a unique displayed diff-header path can
identify the panel after stripping bidirectional formatting marks. Retain
labels, known owners, and any generated notice already seen. Retain viewed
state when the control is absent and refresh it when the control returns.
Refresh capabilities from the current page. On viewed changes, update the
viewed label alone. Reclassify when paths, statuses, owners, generated notices,
or metadata change. A panel remount alone leaves classification intact.

## Repository metadata

Use cached or bundled metadata for the first paint. Prefetch on review entry,
even before the tree mounts or the menu opens. Update labels as reads finish.

Overlay the pull's changed metadata files on the branch copy. Each changed file
replaces its branch counterpart in full, and a deletion removes it. Read only
changed metadata paths from the pull's resolved head, even if the branch read
fails. If a pull read fails, keep the cached overlay, including deletions, over
the available branch metadata.

Use one authenticated GitHub code search to list default-branch
`.gitattributes` and CODEOWNERS paths with blob IDs. Send the request with
credentials, `Accept: application/json`, and
`X-Requested-With: XMLHttpRequest`. Read each page from
`payload.blackbirdSearchRoute` in the JSON body. Accept a page only when that
object has `logged_in` true, `errors` absent, null, or an empty array, and
`results` as an array of entries with string `path` and `blob_sha` fields. A
signed-in empty `results` array is a valid empty listing. Follow pagination
from `page_count`. Reject a listing on sign-out, HTTP or search errors,
non-JSON or malformed results, missing route data, or a page count above ten.
Fetch only the chosen CODEOWNERS and attributes ancestral to observed paths.
If the overlay deletes the chosen CODEOWNERS, choose the next known location
and fetch its text from the base branch if needed. On a refreshed listing,
drop absent paths and reuse texts with unchanged path and blob. A streamed
path can require another known ancestor even with a fresh listing.

Keep an existing listing if search fails. If search fails without a cached
listing, probe the root attributes and all three CODEOWNERS locations together.
Use those four probes at the base branch for a non-default base, since GitHub
derives ownership from the base. Take the base from the first matching
repository branch link in the pull header and the default branch from that
repository's embedded page data. If either is missing, use the default branch.

Store branch metadata in extension local storage under
`diffseek:metadata:owner/repo` for the default branch, or
`diffseek:metadata:owner/repo@branch` for a non-default base, and keep each
pull overlay in that same record, keyed by pull number. A stored record has
`version`, a `files` map of path to `{ blob, text? }`, a listing
`refreshedAt`, a `pulls` array of numbers, and an `overlays` map of pull
number to `{ oid, refreshedAt?, files }`, where each overlay file text is a
string or null for a deletion. Keep the branch listing fresh for seven days
and the pull overlay for two. Reuse a still-fresh listing and overlay without
searching or rereading raw files until they expire or the head changes.
Accept cache versions 3 and 4. A version 3 overlay without a timestamp
inherits the listing's time. Ignore the older per-pull key
`diffseek:metadata:prs` and remove it after a successful cache write.

Reuse a fresh overlay's head and files, including deletions. Check the head
before filling a newly streamed metadata path. If unchanged, fetch only missing
paths and keep the original timestamp. At a new head, read all current diff
metadata paths. Serve a due copy immediately and reread it after three seconds
without a native page change. A successful quiet reread renews a due overlay's
timestamp. Reuse cached bodies if the head is unchanged. Another quiet reread
requires a native page change. On failure, keep the previous text and
timestamp. Retry a failed lookup once, then wait for the next quiet reread.
Serialize metadata refreshes and recheck the accumulated paths after a read so
paths that arrived during it are covered. Apply successful reads in memory even
if a cache write fails.

Route content script reads through the service worker. The extension needs the
`storage` permission and host access to GitHub and its raw-file domain. Take a
repository for metadata search, a repository and pull number for head lookup,
and a repository, ref, and path for raw files. Require two repository segments,
a positive safe integer for the pull, and valid segments in the repository,
ref, and path. Reject backslashes and empty, dot, or double-dot segments.
Construct credentialed requests at this boundary. For a raw read, encode the
ref as one component and each path segment separately. Only a 404 means
missing. Start a needed head lookup alongside the branch read and share it
while in flight. Use the last 40-digit lowercase hexadecimal commit OID in the
pull's commits page. Bound each request and the wait for a worker reply to 20
seconds.

## Labels and rule precedence

Compose independent label sources for owner, group, format, generated, and
change status. Add `viewed=true` for a viewed file. Read change status from the
tree item's icon class: `octicon-file-added`, `octicon-file-removed`,
`octicon-file-moved`, or `octicon-file-diff` as added, deleted, renamed, or
modified, respectively. Count each distinct facet/value pair once per file.

Use the first available CODEOWNERS file in order of precedence.
`.github/CODEOWNERS` comes first, then root `CODEOWNERS`, then
`docs/CODEOWNERS`. The last matching rule wins, including a rule with no
owners. Without a match, read each tooltip's ARIA label, or its text if the
label is absent. Take distinct user or team handles from the first one whose
trimmed text starts with “Owned by”. Keep all owners in one facet.

Apply nested `.gitattributes` from ancestor directories in order. Interpret
only `group`, `linguist-language`, and `linguist-generated`. Assignments can
set a value, unset it with `-name`, or reset it with `!name`. Later matching
assignments win. Group and language require nonempty string values. Generated
accepts the bare flag or a value equal to `true` ignoring case. Use only
repository rules if any of them sets, unsets, or resets `group` or
`linguist-language`. Otherwise apply the bundled rules first, then the
repository rules. For an unmatched format, use the lowercased suffix after the
basename's last dot. A basename with no dot beyond its first character has no
extension.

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
pattern with an internal slash and a literal final segment. Skip blank and
comment lines. Split CODEOWNERS rules on whitespace and end the owner list at
the first token starting with `#`. Skip patterns starting with `!` or an
escaped hash, and patterns containing square brackets. Attribute patterns
without a slash match names throughout their directory tree. Patterns with a
slash are relative to the attributes file's directory. Preserve spaces in
patterns and values when double-quoted or backslash-escaped. Skip negated
attribute patterns and macro declarations.

Use `Unmapped` as the owner fallback in labels and saved selections. Display it
as `No owner`. The group and format fallbacks are `No groups` and
`No extension`. When at least two mapped owner choices all share the same
`@org/` prefix, omit that prefix from their display names only. In a shown
facet, keep excluded values among the choices so the reviewer can clear them
even when they are absent from the catalog. Omit a facet when its only menu
value is its fallback. Sort values case-insensitively, breaking ties by exact
spelling, with fallbacks last. In Formats, sort `linguist-language` labels,
including bundled aliases, before extension labels.

## Filter and viewed projection

Store selection as excluded values per facet. Clicking an ordinary filter row
toggles that value and leaves the menu open. A file fails the label predicate
when any facet has at least one value on that file and every one of those
values is excluded. This gives OR within a facet and AND across facets. A file
with two owners passes the owner filter while either remains included.

Use one pure projection for tree and diff visibility, menu counts, and viewed
indicators and actions. Keep GitHub's file order. For each menu row, count all
files with its label and count as visible only those that pass the label
predicate. Derive the markable count, viewed count, and action paths from that
row's viewed scope.

- A menu category includes every markable file in the category, regardless of
  filters. Its badge still reads visible over total.
- A folder includes markable descendants that pass all active filters except
  the Viewed hiding rule.
- An individual tree file uses the same eligibility as a folder descendant.
  Omit the tree circle when the scope is empty.

Files without a native Viewed control contribute to row totals and stay outside
viewed scopes. Derive the circle and its action from the same scope. The circle
is empty when none are viewed, partial when some are viewed, and filled when
all are viewed. Clicking an empty or partial circle marks only unread files.
Clicking a filled circle unmarks all files in scope.

## Page and menu presentation

Hide filtered tree rows, their diff regions, and empty folders with
`data-diffseek-filtered-out` and CSS `display: none !important`. Keep rows and
their ancestors visible if the row is unavailable or has no unique eligible
diff region, even when its labels fail the filter. Clear the hiding attribute
on a panel that reverts to Loading. A newly hidden panel needs a mounted tree
row. Leave GitHub's collapse controls untouched so reviewer collapses stay
intact. A filter click preserves the route and URL hash and issues no scroll
command. Hiding panels can shift the browser's scroll offset. If the file tree
disappears, restore native presentation so filtered diff panels become
reachable. Show an unavailable status if exclusions are active. On teardown,
remove the attribute even from detached nodes.

Draw circles with CSS at the corners of GitHub's existing tree icon wrappers to
preserve the React-owned structure. Delegate the viewed click within the icon
wrapper and leave the rest of the row to GitHub's navigation. Give each circle
a generic action name and matching tooltip. Use “Mark viewed” or “Unmark” for a
file, and “Mark all viewed”, “Mark the rest viewed”, or “Unmark all” for a
scope. Use an outline with `aria-pressed="false"` for empty, an off-center disc
in a ring with `aria-pressed="mixed"` for partial, and a solid circle with a
check and `aria-pressed="true"` for filled.

Take over only the menu named `Filter options` by a direct or referenced label.
If its native `Clear filters` control is present, click it once and wait for it
to disappear before hiding native rows. On teardown restore only the rows
DiffSeek hid. Use GitHub's screen-height overlay as the sole scroll container.
Match its light, dark, and automatic themes.

Start the menu with Viewed files, even at zero. Show Generated files next only
when at least one generated file exists, even if Generated is excluded. Do not
keep a zero-total Generated row merely because it is excluded. Follow with
Owners, Groups, Formats, and Change status in that order when they have
values. Show `…` for counts until the first
metadata read finishes, including its immediate retry. Returning to the same
review in the same document shows counts immediately once they have settled.
When a row has a viewed action, its count badge and circle invoke the same
command. Otherwise show its count as plain text.

Use a check for inclusion, no mark for exclusion, and a dash for an
extension-wide hidden default. Give the remembered rows a tooltip and
accessible label with the current and next cycle step. Show the separate
auto-view switch as pressed when enabled. Disable the Generated row's
inclusion control, its count and circle actions, and the auto-view switch
only when auto-view work is ready to queue or in flight.

In sections with multiple values, offer “only” to include one value. In
sections with exclusions, offer “all” to include every value. Each shortcut
affects only its facet. Show “only” as pressed when its value alone is
included. Make both available on hover and keyboard focus, and keep focus on
the corresponding control when the menu updates. Up and Down wrap through
enabled menu buttons. Home and End reach the first and last. Activating menu
reset moves focus to the first filter row before reset disables itself.

Place Reset filters at the menu's upper right. Reveal its label on hover or
focus. With no review-scoped exclusions, reserve its space and keep it
invisible and outside keyboard order.

Insert the bare reset icon as a persistent sibling in GitHub's wrapper when
restoring a saved review or when the owned menu closes. Identify the live Filter options
trigger by its CSS anchor. Keep it while connected and correctly named, even if
the anchor disappears. Hide the icon on rename and ignore static duplicates.
Center it on the filter button's top-right corner, out of the toolbar's flow.
CSS shows it while the file tree is present, review-scoped exclusions exist,
and the trigger is closed.

## Native viewed commands and notifications

Queue viewed commands in invocation order. Let feedback paint before executing
each command, then process its files serially. Before each file, re-find its
current Viewed button and skip the click if the desired state already holds.
Arm observation before clicking and wait for the desired ARIA state on the
current control. A missing button or a click unconfirmed after 1.5 seconds
fails that file. Continue with the rest of the batch. A reviewer's native click
invalidates queued commands for that file. Stop the queue with the session.
Report a failed action and leave any retry to the reviewer.

After metadata settles, auto-view attempts to mark each unread generated file
once per enable period using the same queue. Turning auto-view off clears
attempts, so turning it back on can mark a previously attempted file that is
now unread. An unattempted unread file stays pending until its native Viewed
control appears.

Announce short, generic messages for viewed actions and preference changes in a
polite live region. Omit repository paths and counts. Show progress for a
folder or category action, even for one file, and update it in place with the
result. Distinguish visible folder files from the whole category in the
message. Show only the result for an individual-file action. Remove cancelled
progress without announcing an outcome. While auto-view is enabled, keep an
existing progress notice until metadata has settled, no batch is running, and
every known generated file is viewed or has been attempted. Start a new notice
when a newly discovered file queues work after completion. Carry failures
across batches sharing one auto-view notice. For partial or full failure, give
a short retry prompt and leave the native controls to show which files remain
unread.

Keep a finished message up for at least five seconds before allowing page input
to dismiss it. Ignore earlier input. After that interval, dismiss it on the
reviewer's next click, key press, or wheel scroll. A newer message replaces
finished messages and leaves other progress notices in place. A click on the
message itself dismisses it immediately.

## Reconciliation

Schedule reconciliation from events. Queue reviewer input, viewed and collapse
ARIA changes, menu changes, and tree replacement for the next task. Coalesce
streamed structural changes and metadata updates on the next animation frame.
Adding or removing only loading placeholders postpones quiet metadata refresh
without a render. Combine requests for the same pass. An immediate task supersedes a
pending frame. Keep changed metadata for the next pass when the menu is closed,
no filter is active and auto-view is off. Ignore diff-body noise for rendering
and ignore DiffSeek's own writes. Defer mutation reconciliation during an
auto-view batch until it ends.

Track separate keys for tree structure, region structure, and classification.
Use them to refresh capabilities on remount without reparsing metadata. Apply
the page and menu portions of the pure plan independently so replaced nodes
receive the current presentation and an unchanged owned menu keeps its DOM.
Patch counts, viewed actions, and control states in place while the menu's
structure still fits. Rebuild when its rows or controls change.

## Preference lifetimes

With no saved defaults, hide viewed and generated files and auto-view generated
files. Store defaults in extension local storage under
`diffseek:filter-defaults` as a record of `hidden` and `viewed` string arrays.
Honor any saved record, including an empty one, and leave storage untouched on
read. An unreadable preference store or a stored value that is not a record
starts with no remembered settings. Ignore unsupported preference values. Read
a legacy record that stored generated mark-as-read beside always-hide as
Always hide plus auto-view, without rewriting storage.

The Viewed files and Generated files filter controls cycle from Show now to
Hide now to Always hide and back to Show now. The fresh implicit always-hide
state advances to Show now on its first click. Hide now applies to the current
review. Always hide is an extension-wide default in local storage, as is the
separate generated auto-view setting. Toggling auto-view leaves filter
selection unchanged.

Save the full exclusion selection in the tab's session storage under
`diffseek:filters:` plus the review key. On reload or return, a saved
selection takes precedence as a whole, even when empty. With no usable
selection, start from the remembered defaults, as in a fresh tab. If session
storage cannot be written, keep the selection in memory. Reset clears the
selection and reapplies the current hidden defaults.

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
