#!/usr/bin/env bash
# 把记忆数据目录初始化为 git 仓库（设计第 2 章纪律：记忆目录用版本管理，每次巩固自动提交一次）。
# 用法：bash tools/init-data-git.sh [数据目录]   默认 ./data
set -e
DIR="${1:-./data}"
cd "$DIR"
if [ ! -d .git ]; then
  git init -q
  echo "已在 $DIR 初始化 git 仓库"
else
  echo "$DIR 已是 git 仓库"
fi
git add -A
git -c user.name="yishu" -c user.email="yishu@localhost" commit -q -m "chore: 初始化忆枢记忆目录" || echo "（无变更可提交，跳过）"
echo "完成。后续每次巩固 apply 后建议提交一次：git -C $DIR add -A && git -C $DIR commit -m consolidate"
