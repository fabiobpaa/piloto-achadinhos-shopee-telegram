#!/usr/bin/env bash
# Verifica se algum segredo vazou em arquivos versionáveis do piloto.
#
# O que procura:
#  - token de bot do Telegram (formato 123456789:AAE... com 35 caracteres);
#  - atribuições com valor real (não vazio/placeholder) de
#    TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, DASHBOARD_PASSWORD,
#    SHOPEE_APP_SECRET e TELEGRAM_ADMIN_IDS fora de .env/.env.example;
#  - .env versionado no git (nunca pode acontecer — está no .gitignore).
#
# Uso: bash scripts/check-secrets.sh   (saída 0 = limpo, 1 = achado)
# Roda também no CI (job pilot e health-check, antes de qualquer passo).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FAIL=0

SEARCH_DIRS=()
for d in src .github scripts dashboard; do
  [ -d "$ROOT/$d" ] && SEARCH_DIRS+=("$ROOT/$d")
done

echo "[check-secrets] Procurando segredos em: ${SEARCH_DIRS[*]:-nenhum diretório}"

# 1) Padrão de token de bot do Telegram em qualquer arquivo versionável.
#    (O .env.example tem os campos vazios; um token real aqui é vazamento.)
if grep -RInE --exclude-dir=node_modules --exclude-dir=.git \
    -e '[0-9]{8,10}:[A-Za-z0-9_-]{35}' \
    "${SEARCH_DIRS[@]}" 2>/dev/null; then
  echo "ERRO: possível token de bot do Telegram encontrado acima." >&2
  FAIL=1
fi

# 2) Atribuição com valor (não placeholder) para variáveis sensíveis.
#    Permite: vazio, ${...}, $VAR, e placeholders comuns (xxx, change-me...).
if grep -RInE --exclude-dir=node_modules --exclude-dir=.git \
    -e '(TELEGRAM_BOT_TOKEN|TELEGRAM_CHAT_ID|DASHBOARD_PASSWORD|SHOPEE_APP_SECRET|SHOPEE_APP_ID|TELEGRAM_ADMIN_IDS)[[:space:]]*=[[:space:]]*["'"'"']?[A-Za-z0-9_@+./-]{4,}' \
    "${SEARCH_DIRS[@]}" 2>/dev/null | grep -viE '(xxx|change-?me|seu-|sua-|your-|placeholder|exemplo|TODO)'; then
  echo "ERRO: possível segredo atribuído acima. Segredos vivem SÓ no .env (local) ou em GitHub Secrets (CI)." >&2
  FAIL=1
fi

# 3) .env versionado no git (o .gitignore deve barrar; se passou, é crítico).
if git -C "$ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if git -C "$ROOT" ls-files | grep -qx '\.env'; then
    echo "ERRO: .env está versionado no git!" >&2
    FAIL=1
  fi
  # 4) .env.example não pode conter token real (só placeholders/vazio).
  if [ -f "$ROOT/.env.example" ] && grep -qE '[0-9]{8,10}:[A-Za-z0-9_-]{35}' "$ROOT/.env.example"; then
    echo "ERRO: .env.example contém um token real." >&2
    FAIL=1
  fi
fi

if [ "$FAIL" -eq 0 ]; then
  echo "[check-secrets] OK — nenhum segredo encontrado."
fi
exit "$FAIL"
