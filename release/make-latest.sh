#!/bin/bash
# 由 release/updates.json 生成随 Release 发布的 latest.json。
# 用法：release/make-latest.sh <版本> <安装包地址> <输出文件>
set -euo pipefail
version="${1:?缺少版本}"
download="${2:?缺少安装包地址}"
output="${3:?缺少输出文件}"
source="$(cd "$(dirname "$0")" && pwd)/updates.json"

jq --arg version "$version" --arg download "$download" --arg published "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '
  def parts: if test("^[0-9]+\\.[0-9]+\\.[0-9]+$") then split(".") | map(tonumber) else error("版本号格式不正确：" + .) end;
  def check(condition; message): if condition then . else error(message) end;
  def filled: type == "array" and length > 0 and all(.[]; type == "string" and test("\\S"));
  ($version | parts) as $current
  | check(any(.releases[]; .version == $version); "updates.json 缺少 " + $version + " 的更新说明")
  | check(all(.releases[]; (.notes["zh-Hans"] | filled) and (.notes.en | filled)); "每个版本都需要中文（zh-Hans）和英文（en）更新说明")
  | check(([.releases[].version] | length) == ([.releases[].version] | unique | length); "updates.json 中有重复版本")
  | check((.minimumVersion | parts) <= $current; "minimumVersion 高于本次发布的版本")
  | check(.minimumSystem | test("^[0-9]+(\\.[0-9]+){0,2}$"); "minimumSystem 格式不正确")
  | {
      schema: 1,
      version: $version,
      publishedAt: $published,
      minimumVersion,
      minimumSystem,
      download: $download,
      releases: ([.releases[] | select((.version | parts) <= $current) | {version, notes}] | sort_by(.version | parts) | reverse | .[:10])
    }
' "$source" > "$output.partial"
mv "$output.partial" "$output"
