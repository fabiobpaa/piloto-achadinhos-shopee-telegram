#!/usr/bin/env bash
# Watchdog do cron do piloto (2026-12-10).
#
# POR QUÊ: o agendador do GitHub Actions NUNCA disparou sozinho desde a
# criação do repo — 0 runs com event=schedule em 2026-12-10 11:31, com o
# workflow ativo, Actions habilitado e o cron '*/15 * * * *' no pilot.yml.
# Causa raiz não identificada no GitHub (workflow ativo, branch main,
# sem erro visível); o push de correções pode re-registrar o agendamento,
# mas não dá para contar com isso.
#
# O QUE FAZ: roda por cron na VM a cada 15 min (deslocado 2 min do quarto
# de hora: 2,17,32,47) e dispara `workflow_dispatch` SÓ se nenhum ciclo
# rodou nos últimos 25 min. Se o agendador do GitHub voltar a funcionar,
# o watchdog não dispara nada — e dois ciclos nunca concorrem, porque o
# disparo só acontece quando o piloto está parado há mais de 25 min.
#
# USO: bash scripts/watchdog-dispatch.sh (precisa de `gh` autenticado).
set -euo pipefail
REPO="zappaofertas/piloto-achadinhos-shopee-telegram"
WORKFLOW="pilot-shopee-telegram"
GUARD_MINUTES=25

LAST=$(gh run list --repo "$REPO" --workflow "$WORKFLOW" --limit 1 --json createdAt --jq '.[0].createdAt // empty' 2>/dev/null || true)
if [ -z "$LAST" ]; then
  echo "Nenhuma run encontrada — disparando o piloto."
  gh workflow run "$WORKFLOW" --repo "$REPO" --ref main
  exit 0
fi
LAST_TS=$(date -d "$LAST" +%s)
NOW_TS=$(date +%s)
AGE_MIN=$(( (NOW_TS - LAST_TS) / 60 ))
echo "Última run: $LAST (${AGE_MIN} min atrás)."
if [ "$AGE_MIN" -lt "$GUARD_MINUTES" ]; then
  echo "Ciclo recente — nada a fazer (o agendamento está vivo)."
  exit 0
fi
echo "Sem ciclo há ${AGE_MIN} min — disparando o piloto."
gh workflow run "$WORKFLOW" --repo "$REPO" --ref main
