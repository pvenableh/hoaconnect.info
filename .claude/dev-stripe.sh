#!/bin/sh
# Dev server that accepts Stripe CLI-forwarded test events (stripe listen --api-key <app test key>).
# Reads the app's test key from .env; never prints it or the signing secret.
export PATH="$HOME/.local/share/fnm/aliases/default/bin:$PATH"
KEY=$(grep '^STRIPE_SECRET_KEY_TEST=' .env | cut -d= -f2- | tr -d '"'"'")
STRIPE_WEBHOOK_SECRET_CONNECT_TEST=$(stripe listen --api-key "$KEY" --print-secret 2>/dev/null) \
  NUXT_PORT=${PORT:-3000} PORT=24678 exec pnpm dev
