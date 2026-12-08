#!/bin/sh
# Container entrypoint (Dockerfile). One job before the server starts: a
# platform that only has environment variables (Railway) cannot hold the
# yt-dlp cookie file the droplet keeps at /etc/yt-dlp/instagram.cookies, so
# YT_DLP_COOKIES_B64 carries it instead:
#
#   base64 < instagram.cookies | tr -d '\n'     # paste as YT_DLP_COOKIES_B64
#
# Base64 because the Netscape cookie format is tab-separated and a dashboard
# text field does not keep tabs. An explicit YT_DLP_COOKIES_FILE wins. A value
# that does not decode is dropped with a warning: yt-dlp then runs without
# cookies, as it does when neither variable is set.
set -eu

if [ -n "${YT_DLP_COOKIES_B64:-}" ] && [ -z "${YT_DLP_COOKIES_FILE:-}" ]; then
  cookies="${TMPDIR:-/tmp}/yt-dlp-instagram.cookies"
  if (umask 077 && printf '%s' "$YT_DLP_COOKIES_B64" | base64 -d > "$cookies") 2>/dev/null && [ -s "$cookies" ]; then
    export YT_DLP_COOKIES_FILE="$cookies"
  else
    rm -f "$cookies"
    echo "[entrypoint] WARN: YT_DLP_COOKIES_B64 is not valid base64; yt-dlp runs without cookies" >&2
  fi
fi
# The server has no use for the encoded copy.
unset YT_DLP_COOKIES_B64

exec "$@"
