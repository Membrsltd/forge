#!/usr/bin/env bash
#
# Fails while any owner placeholder is still unset.
#
# This exists because a placeholder that merely looks wrong in a diff is easy to
# ship. Two kinds are genuinely dangerous once the repository and the landing
# page are public:
#
#   - a checkout link pointing at a placeholder host, which renders as a working
#     "Buy" button and fails at the click
#
# Run it before tagging a release or publishing site/. Deliberate sentinels are
# excluded by path below, not by pattern, so a real placeholder cannot hide
# behind a pattern that happens to match a test.
set -uo pipefail
cd "$(dirname "$0")/.."

status=0

# Test fixtures that assert the app treats template values as unconfigured.
# These SHOULD contain the placeholder strings; finding them is the point.
EXCLUDES=(
  ":!apps/desktop-main/src/__tests__"
  ":!docs/LAUNCH-CHECKLIST.md"
  # Describes past states, including placeholders that have since been removed.
  # A changelog quoting "https://YOUR_PERSONAL_CHECKOUT_URL" while explaining
  # that those links were taken out is history, not configuration.
  ":!CHANGELOG.md"
  ":!docs/MONETIZATION.md"
  ":!scripts/check-placeholders.sh"
)

report() {
  local label="$1" pattern="$2"
  local hits
  hits=$(git grep -nIE "$pattern" -- . "${EXCLUDES[@]}" 2>/dev/null || true)
  if [ -n "$hits" ]; then
    printf '\n%s still unset:\n' "$label"
    printf '%s\n' "$hits" | sed 's/^/  /'
    status=1
  fi
}

report "Checkout and storefront links" 'YOUR_(PERSONAL|PRO)_CHECKOUT_URL|YOUR_POLAR_ORGANISATION|YOUR_KOFI_NAME|YOUR_BMC_NAME'
report "Repository or account names"   'YOUR_GITHUB_USERNAME'
# An address at example.com, or a note to self left in the text. The README
# shipped "support@forge.example.com (replace before publishing)" on a public
# repository because nothing here looked for it.
report "Contact addresses and notes to self" '[A-Za-z0-9._-]+@[A-Za-z0-9.-]*example\.(com|org)|replace before publishing'
# The legal documents were removed rather than shipped with unfilled fields, so
# there is nothing to check here. If you add a privacy notice or terms, add a
# report line for whatever placeholders they carry while drafting.

# A live anchor to a placeholder host is worse than an unset one, because it
# looks like it works. The landing page should carry no such link at all.
live_links=$(git grep -nIE 'href="https?://YOUR[_-]' -- . "${EXCLUDES[@]}" 2>/dev/null \
  | grep -vE ':[[:space:]]*(<!--|#|\*)' || true)
if [ -n "$live_links" ]; then
  printf '\nLive links to a placeholder host (these render as working buttons):\n'
  printf '%s\n' "$live_links" | sed 's/^/  /'
  status=1
fi

if [ "$status" -eq 0 ]; then
  printf 'No unset placeholders outside the documented checklist and test fixtures.\n'
else
  printf '\nSee docs/LAUNCH-CHECKLIST.md. These are business and legal decisions;\n'
  printf 'the code cannot choose them for you.\n'
fi
exit "$status"
