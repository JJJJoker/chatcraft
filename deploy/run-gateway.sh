#!/bin/bash
# ChatCraft 本机网关：前端 + Chatto API 合成一个入口，供反向隧道暴露。
# 由 launchd（com.tth.chatcraft-gateway）常驻。
set -euo pipefail

DIR="/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/deploy"
NODE="$(command -v node || echo /usr/local/bin/node)"

cd "$DIR"
exec "$NODE" gateway.mjs 13700
