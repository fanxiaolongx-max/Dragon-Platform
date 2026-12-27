#!/bin/bash
# 安卓固定签名：在本机生成一把签名密钥，并存进 GitHub 仓库的 Actions secrets，之后每个版本都用它签名，才能直接覆盖安装。
# 只需要运行一次；再次运行不会换密钥，只会重新上传同一把。
#   bash scripts/android-signing-key.sh            生成（没有时）并上传
#   bash scripts/android-signing-key.sh --local    只在本机生成，不上传
# 密钥和密码放在 ~/.config/dragon-claw/android-signing/，不进仓库，也不会显示在屏幕上。
# 这个目录一定要备份：丢了以后，所有安卓用户都得卸载重装。
set -euo pipefail
umask 077
REPO="${DRAGON_REPO:-fanxiaolongx-max/Dragon-Platform}"
DIR="${DRAGON_ANDROID_SIGNING_DIR:-$HOME/.config/dragon-claw/android-signing}"
STORE="$DIR/release.keystore"
PASS="$DIR/password.txt"
ALIAS="dragonclaw"

keytool_path() {
    if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/keytool" ]; then echo "$JAVA_HOME/bin/keytool"; return; fi
    if command -v keytool >/dev/null && keytool -help >/dev/null 2>&1; then command -v keytool; return; fi
    local studio="/Applications/Android Studio.app/Contents/jbr/Contents/Home/bin/keytool"
    [ -x "$studio" ] && { echo "$studio"; return; }
    echo "没有找到 keytool，请先安装 JDK 或 Android Studio。" >&2
    exit 1
}
KEYTOOL="$(keytool_path)"

if [ -f "$STORE" ] && [ -f "$PASS" ]; then
    echo "使用已有的签名密钥：$STORE"
elif [ -e "$STORE" ] || [ -e "$PASS" ]; then
    echo "$DIR 里的密钥或密码只剩一个，为避免覆盖已停止。请从备份恢复后再运行。" >&2
    exit 1
else
    mkdir -p "$DIR"
    openssl rand -hex 24 | tr -d '\n' > "$PASS"
    "$KEYTOOL" -genkeypair -keystore "$STORE" -storetype PKCS12 -storepass:file "$PASS" \
        -alias "$ALIAS" -keyalg RSA -keysize 4096 -validity 18250 -dname "CN=Dragon Claw" >/dev/null 2>&1 \
        || { rm -f "$STORE" "$PASS"; echo "生成密钥失败。" >&2; exit 1; }
    echo "已生成签名密钥：$STORE"
fi
echo "证书指纹（可公开）："
"$KEYTOOL" -list -v -keystore "$STORE" -storepass:file "$PASS" -alias "$ALIAS" 2>/dev/null | grep "SHA256:" | sed 's/^[[:space:]]*/  /'

if [ "${1:-}" = "--local" ]; then echo "没有上传。"; exit 0; fi

base64 < "$STORE" | tr -d '\n' | gh secret set ANDROID_KEYSTORE_BASE64 --repo "$REPO"
gh secret set ANDROID_KEYSTORE_PASSWORD --repo "$REPO" < "$PASS"
gh secret set ANDROID_KEY_PASSWORD --repo "$REPO" < "$PASS"
printf %s "$ALIAS" | gh secret set ANDROID_KEY_ALIAS --repo "$REPO"
echo
echo "完成。下一个版本开始使用固定签名。"
echo "请现在备份整个文件夹：$DIR"
