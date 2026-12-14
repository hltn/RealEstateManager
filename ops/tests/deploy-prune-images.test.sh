#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# ops/tests/deploy-prune-images.test.sh — test shell KHÔNG cần Docker thật cho prune_old_images của deploy.sh (hàm THẬT trích bằng sed, `docker` giả):
#   - DEPLOY_KEEP_IMAGES=0 (mặc định): không gọi docker nào, không xóa gì (production giữ nguyên đường lui pre-*)
#   - KEEP=N: giữ N image mới nhất mỗi vai trò; xóa mọi thẻ release/pre-* của image cũ hơn
#   - không bao giờ xóa: thẻ `current`/`latest`, image của thẻ `current`, image mà container (kể cả đã dừng) đang dùng
#   - chỉ đụng hai repo BE/FE; `docker rmi` không bao giờ kèm -f; lỗi rmi chỉ cảnh báo, hàm vẫn trả 0
#
# Chạy:  bash ops/tests/deploy-prune-images.test.sh      (thoát 0 nếu mọi ca đạt, 1 nếu có ca hỏng)
# ─────────────────────────────────────────────────────────────────────────────
# shellcheck disable=SC2034,SC2329,SC2016  # biến/hàm dùng qua eval hàm trích từ deploy.sh
set -uo pipefail

TEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$TEST_DIR/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

PASS=0
FAIL=0
ok()   { PASS=$((PASS + 1)); }
fail() { FAIL=$((FAIL + 1)); printf 'FAIL: %s\n' "$*" >&2; }
expect_eq() { if [[ "$2" == "$3" ]]; then ok; else fail "$1: mong đợi [$2], nhận [$3]"; fi; }
expect_contains() { if [[ "$3" == *"$2"* ]]; then ok; else fail "$1: không thấy [$2] trong [$3]"; fi; }
expect_not_contains() { if [[ "$3" != *"$2"* ]]; then ok; else fail "$1: không được có [$2] trong [$3]"; fi; }

LOG_PREFIX="test"
# shellcheck source=ops/lib/ops-common.sh
source "$ROOT_DIR/ops/lib/ops-common.sh"

src="$(sed -n "/^prune_old_images() {/,/^}/p" "$ROOT_DIR/deploy.sh")"
[[ -n "$src" ]] || { echo "Không trích được prune_old_images từ deploy.sh" >&2; exit 2; }
eval "$src"

# ── Docker giả ───────────────────────────────────────────────────────────────
# Kho image giả (mới nhất trước, như `docker images`): "<id> <thẻ>" theo từng repo. Mỗi lần gọi docker ghi vào CALLS_FILE.
CALLS_FILE="$TMP/calls"; export CALLS_FILE
BE="realestatemanager-backend"
FE="realestatemanager-frontend"
docker() {
  printf 'docker %s\n' "$*" >> "$CALLS_FILE"
  case "$1" in
    ps) printf '%s\n' ${FAKE_CONTAINERS:-} ;;
    inspect) shift 3; for c in "$@"; do eval "printf '%s\n' \"\${FAKE_IMG_OF_$c:-}\""; done ;;
    image) case "$*" in *"$BE:current"*) printf '%s\n' "${FAKE_CURRENT_BE:-}" ;; *"$FE:current"*) printf '%s\n' "${FAKE_CURRENT_FE:-}" ;; esac ;;
    images) case "$*" in *"$BE") printf '%s' "$FAKE_IMAGES_BE" ;; *"$FE") printf '%s' "$FAKE_IMAGES_FE" ;; esac ;;
    rmi) [[ "${FAKE_RMI_RC:-0}" == 0 ]] || return 1; return 0 ;;
  esac
}
export -f docker

BE_NAME="$BE"; FE_NAME="$FE"
# Backend: e (mới, đang là current) > d (container dừng đang dùng) > c, b, a (cũ). Mỗi image có thể có cả thẻ release lẫn pre-*.
FAKE_IMAGES_BE=$'sha256:e 1.0.7-eeeeeee\nsha256:e current\nsha256:d 1.0.6-ddddddd\nsha256:d pre-20261214-140452\nsha256:c 1.0.6-ccccccc\nsha256:c pre-20261211-163506\nsha256:b 1.0.6-bbbbbbb\nsha256:a pre-20261210-170707\nsha256:a latest\n'
FAKE_IMAGES_FE=$'sha256:f2 1.0.7-eeeeeee\nsha256:f2 current\nsha256:f1 1.0.6-ddddddd\nsha256:f0 pre-20261210-170707\n'
FAKE_CURRENT_BE="sha256:e"; FAKE_CURRENT_FE="sha256:f2"
FAKE_CONTAINERS="cdead"; FAKE_IMG_OF_cdead="sha256:d"
export FAKE_IMAGES_BE FAKE_IMAGES_FE FAKE_CURRENT_BE FAKE_CURRENT_FE FAKE_CONTAINERS FAKE_IMG_OF_cdead

run() { : > "$CALLS_FILE"; "$@" > "$TMP/out" 2>&1; echo "rc=$?"; }
rmis() { grep '^docker rmi ' "$CALLS_FILE" | sed 's/^docker rmi //' | sort | tr '\n' ' '; }

# ── KEEP=0: tắt hẳn ──────────────────────────────────────────────────────────
KEEP_IMAGES=0
expect_eq "KEEP=0: thoát 0" "rc=0" "$(run prune_old_images)"
expect_eq "KEEP=0: không gọi docker nào" "0" "$(wc -l < "$CALLS_FILE" | tr -d ' ')"

# ── KEEP=1: giữ 1 image không được bảo vệ mới nhất (c); b, a bị xóa; e (current) và d (container) được bảo vệ ──
KEEP_IMAGES=1
expect_eq "KEEP=1: thoát 0" "rc=0" "$(run prune_old_images)"
r="$(rmis)"
expect_contains "KEEP=1: xóa thẻ release image cũ b" "$BE:1.0.6-bbbbbbb" "$r"
expect_contains "KEEP=1: xóa thẻ pre-* image cũ a" "$BE:pre-20261210-170707" "$r"
expect_not_contains "KEEP=1: không xóa thẻ image c (đang giữ)" "$BE:1.0.6-ccccccc" "$r"
expect_not_contains "KEEP=1: không xóa pre-* của c" "$BE:pre-20261211-163506" "$r"
expect_not_contains "KEEP=1: không xóa image container dừng đang dùng (d)" "1.0.6-ddddddd" "$r"
expect_not_contains "KEEP=1: không xóa pre-* của d" "pre-20261214-140452" "$r"
expect_not_contains "KEEP=1: không xóa thẻ current" ":current" "$r"
expect_not_contains "KEEP=1: không xóa thẻ latest" ":latest" "$r"
expect_not_contains "KEEP=1: không xóa image của current (e)" "1.0.7-eeeeeee" "$r"
expect_contains "KEEP=1: frontend cũ nhất (f0) bị xóa" "$FE:pre-20261210-170707" "$r"
expect_not_contains "KEEP=1: frontend f1 được giữ" "$FE:1.0.6-ddddddd" "$r"
expect_not_contains "KEEP=1: rmi không bao giờ kèm -f" " -f" "$(grep '^docker rmi ' "$CALLS_FILE")"
expect_not_contains "KEEP=1: không đụng repo khác" "redis" "$r"

# ── KEEP=5: nhiều hơn số image có sẵn thì không xóa gì ───────────────────────
KEEP_IMAGES=5
expect_eq "KEEP=5: thoát 0" "rc=0" "$(run prune_old_images)"
expect_eq "KEEP=5: không xóa gì" "" "$(rmis)"

# ── rmi lỗi: chỉ cảnh báo, hàm vẫn trả 0 ─────────────────────────────────────
KEEP_IMAGES=1
expect_eq "rmi lỗi: vẫn thoát 0" "rc=0" "$(FAKE_RMI_RC=1 run prune_old_images)"
expect_contains "rmi lỗi: có cảnh báo" "Không xóa được" "$(cat "$TMP/out")"

# ── deploy.sh nối đúng: biến, kiểm số, điểm gọi sau deploy ───────────────────
expect_contains "deploy.sh đọc DEPLOY_KEEP_IMAGES (mặc định 0)" 'KEEP_IMAGES="${DEPLOY_KEEP_IMAGES:-0}"' "$(cat "$ROOT_DIR/deploy.sh")"
expect_contains "deploy.sh kiểm DEPLOY_KEEP_IMAGES là số" 'DEPLOY_KEEP_IMAGES phải là số nguyên không âm' "$(cat "$ROOT_DIR/deploy.sh")"
expect_contains "deploy.sh gọi prune_old_images sau deploy" 'prune_old_images || true' "$(cat "$ROOT_DIR/deploy.sh")"

echo "deploy-prune-images: PASS=$PASS FAIL=$FAIL"
(( FAIL == 0 ))
