#!/bin/bash
# ChatCraft 的 Chatto 服务：常驻本机 127.0.0.1:4000。
# 由 launchd（com.tth.chatto）管理。数据与配置都在 .server 目录里。
set -euo pipefail

DIR="/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/.server"
cd "$DIR"
exec ./chatto run -c chatto.toml
