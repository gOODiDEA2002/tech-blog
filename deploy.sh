#!/bin/bash

# 技术博客网站部署脚本

echo "🚀 开始部署技术博客网站..."

# 检查Node.js是否安装
if ! command -v node &> /dev/null; then
    echo "❌ Node.js未安装，请先安装Node.js"
    exit 1
fi

# 检查npm是否安装
if ! command -v npm &> /dev/null; then
    echo "❌ npm未安装，请先安装npm"
    exit 1
fi

echo "📦 安装依赖..."
npm install

echo "🔨 构建项目..."
npm run build

echo "✅ 构建完成！"
echo ""
echo "📋 部署说明："
echo "1. 将 docs/.vuepress/dist 目录上传到你的静态网站托管服务"
echo "2. 推荐使用 GitHub Pages: 将dist目录推送到gh-pages分支"
echo "3. 或使用 Netlify/Vercel 等平台自动部署"
echo ""
echo "🌐 本地预览：运行 'npm run dev' 然后在浏览器打开 http://localhost:8080"