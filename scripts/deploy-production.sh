#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 || ! $2 =~ ^[0-9a-f]{40}$ ]]; then
  echo "Usage: npm run deploy -- <GitHub branch> <full commit SHA>" >&2
  exit 2
fi

source_branch=$1
release_commit=$2
git check-ref-format "refs/heads/$source_branch"
release_dir=$(mktemp -d)
trap 'rm -rf -- "$release_dir"' EXIT

git clone --quiet --single-branch --branch="$source_branch" \
  https://github.com/nhannguyenalien/poswithai.git "$release_dir"
cd "$release_dir"
if [[ $(git rev-parse HEAD) != "$release_commit" ]]; then
  echo "The GitHub branch tip does not match the requested commit." >&2
  exit 1
fi

npm ci
npm run check
npm test

project=pos-app
wrangler=./node_modules/.bin/wrangler
production_source=$(
  "$wrangler" pages deployment list --project-name "$project" --environment production --json |
    node -e '
      const fs = require("node:fs");
      const current = JSON.parse(fs.readFileSync(0, "utf8"))[0];
      if (!current || !/^[0-9a-f]{7,40}$/.test(current.Source)) process.exit(1);
      console.log(current.Source);
    '
)
if ! git merge-base --is-ancestor "$production_source" "$release_commit"; then
  echo "The release history does not contain the running production commit ($production_source)." >&2
  exit 1
fi

"$wrangler" pages deploy public --project-name "$project" --branch "$project" \
  --commit-hash "$release_commit"
