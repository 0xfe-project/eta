#!/bin/sh
set -eu

USAGE='usage: install.sh [--rc | --version <version>]
--rc installs the newest release or release candidate. Piped:
  curl -fsSL https://raw.githubusercontent.com/0xfe-project/eta/main/scripts/install/install.sh | sh -s -- --rc'

say() { printf '%s\n' "$*"; }
warn() { printf 'eta install: %s\n' "$*" >&2; }
die() {
  warn "$*"
  exit 1
}

choose_platform() {
  system=$(uname -s)
  machine=$(uname -m)
  case $system in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    MINGW* | MSYS* | CYGWIN*) die "this is Windows: run install.ps1 in PowerShell instead" ;;
    *) os=$system ;;
  esac
  case $machine in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) arch=$machine ;;
  esac
  if [ "$os-$arch" = darwin-x64 ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]; then
    arch=arm64
  fi
  platform=$os-$arch
  case $platform in
    linux-x64 | darwin-arm64) ;;
    *) die "there is no build for $platform. There are builds for linux-x64, darwin-arm64 and windows-x64." ;;
  esac
}

choose_repository() {
  repository=${ETA_RELEASES_URL:-0xfe-project/eta}
  case $repository in
    *@* | *'?'* | *'#'*) die "ETA_RELEASES_URL cannot carry a login, a query or a fragment: give a token in ETA_RELEASES_TOKEN" ;;
    https://github.com/*) api=https://api.github.com/repos/${repository#https://github.com/} ;;
    http://* | https://*) api=$repository ;;
    */*) api=https://api.github.com/repos/$repository ;;
    *) die "ETA_RELEASES_URL is neither owner/name nor an http(s) address" ;;
  esac
  api=${api%/}
  authority=${api#*://}
  origin=${api%%://*}://${authority%%/*}
  if [ "$origin" = https://api.github.com ]; then
    token=${GH_TOKEN:-${GITHUB_TOKEN:-}}
  else
    token=${ETA_RELEASES_TOKEN:-}
  fi
  case $token in
    *[!A-Za-z0-9._~+/=-]*) die "the token in the environment has characters a token cannot have" ;;
  esac
}

request() {
  header=
  case $1 in
    "$origin"/*) if [ -n "$token" ]; then header="header = \"Authorization: Bearer $token\""; fi ;;
  esac
  status=$(printf '%s\n' "$header" | curl -q -sSL --connect-timeout 30 --speed-limit 1 --speed-time 60 \
    --config - -H "Accept: $2" -H 'User-Agent: eta-install' -D "$work/headers" -o "$3" \
    -w '%{http_code}' "$1") || die "could not download $1"
}

fetch() {
  request "$1" "$2" "$3"
  [ "$status" = 200 ] || die "$1: the server answered $status"
}

fields() {
  grep -oE "\"($1)\"[[:space:]]*:[[:space:]]*(\"[^\"]*\"|true|false)" "$2" |
    sed -E 's/^"([^"]*)"[[:space:]]*:[[:space:]]*"?([^"]*)"?$/\1 \2/'
}

host_tags() {
  fields 'tag_name|draft|prerelease' "$1" | awk -v rc="$rc" '
    { value[$1] = $2 }
    ("tag_name" in value) && ("draft" in value) && ("prerelease" in value) {
      tag = value["tag_name"]
      if (value["draft"] == "false" && tag ~ /^[vV][0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$/ &&
          (rc != "" || (value["prerelease"] == "false" && tag !~ /-/))) print tag
      split("", value)
    }'
}

highest_tag() {
  awk '
    {
      version = substr($0, 2)
      dash = index(version, "-")
      split(dash ? substr(version, 1, dash - 1) : version, number, ".")
      key = sprintf("%010d%010d%010d", number[1], number[2], number[3])
      if (!dash) key = key "~"
      else {
        count = split(substr(version, dash + 1), part, ".")
        for (i = 1; i <= count; i++)
          key = key (part[i] ~ /^[0-9]+$/ ? sprintf("!0%010d", part[i]) : "!1" part[i])
      }
      print key, $0
    }' | LC_ALL=C sort | tail -n 1 | cut -d ' ' -f 2
}

latest_tag() {
  tags=
  if [ -z "$rc" ]; then
    request "$api/releases/latest" application/vnd.github+json "$work/list"
    case $status in
      200) tags=$(host_tags "$work/list") ;;
      404) ;;
      *) die "$api/releases/latest: the server answered $status" ;;
    esac
  fi
  url="$api/releases?per_page=100"
  page=0
  while [ -z "$tags" ] && [ -n "$url" ] && [ "$page" -lt 10 ]; do
    fetch "$url" application/vnd.github+json "$work/list"
    tags=$(host_tags "$work/list")
    url=$(tr ',' '\n' <"$work/headers" | sed -n 's/.*<\([^>]*\)>[[:space:]]*;[[:space:]]*rel="next".*/\1/p')
    page=$((page + 1))
  done
  [ -n "$tags" ] || die "$api has no host release (a v* tag); name one with --version"
  tag=$(printf '%s\n' "$tags" | highest_tag)
}

asset_url() {
  fields 'url|name' "$work/release" |
    awk -v name="$1" '$1 == "url" { url = $2 } $1 == "name" && $2 == name { print url; exit }'
}

download() {
  url=$(asset_url "$1")
  [ -n "$url" ] || die "$tag has no $1"
  fetch "$url" application/octet-stream "$work/$1"
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum <"$1"
  else
    shasum -a 256 <"$1"
  fi | awk '{ print $1 }'
}

verify() {
  expected=$(awk -v name="$1" '{ sub(/\r$/, "") } $2 == name || $2 == "*" name { print tolower($1) }' "$work/SHA256SUMS")
  [ -n "$expected" ] && [ "$(sha256_of "$work/$1")" = "$expected" ] ||
    die "$1 does not match SHA256SUMS; nothing was changed"
}

unpack() {
  gzip -dc "$work/$1.gz" >"$work/$1" || die "could not unpack $1.gz; nothing was changed"
}

try_run() {
  chmod 755 "$work/$1"
  "$work/$1" --version </dev/null >/dev/null 2>&1 ||
    die "the downloaded $1 does not run on this computer; nothing was changed"
}

main() {
  tag=
  rc=
  case $#:${1-} in
    0:) ;;
    1:--rc) rc=1 ;;
    2:--version)
      tag=v${2#v}
      case $tag in
        *[!0-9A-Za-z.-]*) die "not a version: $2" ;;
      esac
      ;;
    *) die "$USAGE" ;;
  esac
  [ -n "${HOME:-}" ] || die "HOME is not set, and eta is installed under it"
  choose_platform
  command -v gzip >/dev/null 2>&1 || die "gzip is not installed, and eta is downloaded as a .gz file"
  choose_repository

  bin=$HOME/.eta/bin
  mkdir -p "$bin" || die "could not create $bin"
  work=$(mktemp -d "$bin/.install.XXXXXX") || die "could not write in $bin"
  trap 'rm -rf "$work"' EXIT
  trap 'exit 1' HUP INT TERM

  [ -n "$tag" ] || latest_tag
  fetch "$api/releases/tags/$tag" application/vnd.github+json "$work/release"

  host_asset=
  if [ ! -e "$bin/eta-host" ]; then host_asset=eta-host-$platform; fi
  download SHA256SUMS
  download "eta-$platform.gz"
  verify "eta-$platform.gz"
  unpack "eta-$platform"
  try_run "eta-$platform"
  if [ -n "$host_asset" ]; then
    download "$host_asset"
    verify "$host_asset"
    try_run "$host_asset"
  fi

  if [ -n "$host_asset" ]; then
    mv -f "$work/$host_asset" "$bin/eta-host" || die "could not write $bin/eta-host"
  fi
  mv -f "$work/eta-$platform" "$bin/eta" || die "could not write $bin/eta"

  say "Installed eta ${tag#v} to $bin/eta"
  if [ -n "$host_asset" ]; then
    say "Installed eta-host ${tag#v} to $bin/eta-host"
  else
    installed=$("$bin/eta-host" --version 2>/dev/null </dev/null) || installed=
    case $installed in
      "eta-host ${tag#v}" | "eta-host ${tag#v} "*) say "$bin/eta-host is already ${tag#v}" ;;
      "eta-host "*)
        warn "$bin/eta-host was left as it is ($installed), and eta is now ${tag#v}."
        warn "Upgrade it with \`eta-host upgrade\`, which backs up the database first."
        ;;
      *) warn "$bin/eta-host does not run and was left as it is: delete it and run the installer again." ;;
    esac
  fi
  case :$PATH: in
    *":$bin:"*) ;;
    *)
      say "$bin is not on your PATH. Add this to your shell's startup file (fish: fish_add_path ~/.eta/bin):"
      say '  export PATH="$HOME/.eta/bin:$PATH"'
      ;;
  esac
}

main "$@"
