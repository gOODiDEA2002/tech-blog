# 技术博客网站

基于 VuePress 构建的个人技术博客网站，支持 Markdown 渲染和自动部署。

## 🚀 快速开始

### 环境要求
- Node.js 16+
- npm 或 yarn

### 本地开发

1. **安装依赖**
```bash
npm install
```

2. **启动开发服务器**
```bash
npm run dev
```

3. **访问网站**
打开 http://localhost:8080 查看效果

### 构建生产版本

```bash
npm run build
```

构建产物位于 `docs/.vuepress/dist` 目录

## 📁 项目结构

```
技术博客网站/
├── docs/                    # 文档根目录
│   ├── .vuepress/          # VuePress 配置
│   │   ├── config.js       # 主题配置
│   │   └── dist/           # 构建输出目录
│   ├── blog/               # 博客文章目录
│   │   ├── WebRTC重连机制优化实践.md
│   │   ├── 基于Netty的高性能WebSocket服务器实现.md
│   │   └── ...
│   ├── README.md           # 首页
│   └── about.md            # 关于页面
├── .github/workflows/      # GitHub Actions 配置
├── package.json            # 项目配置
├── deploy.sh              # 部署脚本
└── README.md              # 项目说明
```

## 🌐 部署方式

### 方式一：GitHub Pages（推荐）

1. 将项目推送到 GitHub 仓库
2. 在仓库设置中启用 GitHub Pages，选择 `gh-pages` 分支
3. 每次推送到 `main` 分支时会自动构建并部署

### 方式二：Netlify

1. 连接 GitHub 仓库到 Netlify
2. 构建命令：`npm run build`
3. 发布目录：`docs/.vuepress/dist`

### 方式三：Vercel

1. 连接 GitHub 仓库到 Vercel
2. 构建命令：`npm run build`
3. 输出目录：`docs/.vuepress/dist`

## 📝 添加新文章

1. 在 `docs/blog/` 目录下创建新的 `.md` 文件
2. 在 `docs/.vuepress/config.js` 的 sidebar 配置中添加文章路径
3. 提交并推送更改

## 🎨 自定义配置

### 修改网站信息
编辑 `docs/.vuepress/config.js` 文件：

```javascript
export default defineUserConfig({
  lang: 'zh-CN',
  title: '你的网站标题',
  description: '网站描述',
  // ... 其他配置
})
```

### 修改导航栏
在 `themeConfig.navbar` 中配置导航菜单。

### 修改侧边栏
在 `themeConfig.sidebar` 中配置文章分类和导航。

## 🔧 功能特性

- ✅ Markdown 原生支持
- ✅ 代码高亮
- ✅ Mermaid 流程图
- ✅ 数学公式支持
- ✅ 搜索功能
- ✅ 响应式设计
- ✅ SEO 优化
- ✅ PWA 支持（可选）

## 📚 博客内容

当前包含的技术文章：

### 实时通信
- WebRTC重连机制优化实践
- 基于Netty的高性能WebSocket服务器实现
- 分布式用户在线状态管理

### 消息队列
- 基于RabbitMQ的智能离线消息提醒

### 云原生
- 腾讯云K8s生产环境搭建全流程
- 统一支付平台架构设计

### AI应用
- DeepSeek大模型应用实践

### 前端开发
- uni-app跨平台开发实践
- PDF动态内容叠加实现

### 系统设计
- 订单统计系统设计与优化
- 腾讯电子签第三方应用接入实践

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！

## 📄 许可证

MIT License