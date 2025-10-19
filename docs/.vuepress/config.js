import { defineUserConfig } from 'vuepress'
import { searchPlugin } from '@vuepress/plugin-search'

export default defineUserConfig({
  lang: 'zh-CN',
  title: '袁剑的技术博客',
  description: '分享WebRTC、实时通信、微服务架构、AI应用等技术实践',

  head: [
    ['link', { rel: 'icon', href: '/favicon.ico' }],
    ['meta', { name: 'keywords', content: 'WebRTC,实时通信,微服务,AI应用,架构设计' }],
    ['meta', { name: 'author', content: '袁剑' }]
  ],

  themeConfig: {
    logo: '/logo.png',

    navbar: [
      { text: '首页', link: '/' },
      { text: '博客', link: '/blog/' },
      { text: '关于', link: '/about.md' },
      { text: 'GitHub', link: 'https://github.com/your-username' }
    ],

    sidebar: {
      '/blog/': [
        {
          text: '实时通信',
          collapsible: true,
          children: [
            '/blog/WebRTC重连机制优化实践.md',
            '/blog/基于Netty的高性能WebSocket服务器实现.md',
            '/blog/分布式用户在线状态管理.md'
          ]
        },
        {
          text: '消息队列',
          collapsible: true,
          children: [
            '/blog/基于RabbitMQ的智能离线消息提醒.md'
          ]
        },
        {
          text: '云原生',
          collapsible: true,
          children: [
            '/blog/腾讯云K8s生产环境搭建全流程.md',
            '/blog/统一支付平台架构设计.md'
          ]
        },
        {
          text: 'AI应用',
          collapsible: true,
          children: [
            '/blog/DeepSeek大模型应用实践.md'
          ]
        },
        {
          text: '前端开发',
          collapsible: true,
          children: [
            '/blog/uni-app跨平台开发实践.md',
            '/blog/PDF动态内容叠加实现.md'
          ]
        },
        {
          text: '系统设计',
          collapsible: true,
          children: [
            '/blog/订单统计系统设计与优化.md',
            '/blog/腾讯电子签第三方应用接入实践.md'
          ]
        }
      ]
    },

    // 社交链接
    socialLinks: [
      { icon: 'github', link: 'https://github.com/your-username' },
      { icon: 'twitter', link: 'https://twitter.com/your-username' }
    ],

    // 页脚
    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2025-present 袁剑'
    },

    // 编辑链接
    editLink: false,

    // 最后更新时间
    lastUpdated: true,

    // 贡献者
    contributors: false
  },

  plugins: [
    searchPlugin({
      // 搜索配置
      locales: {
        '/': {
          placeholder: '搜索文章'
        }
      }
    })
  ],

  // Markdown配置
  markdown: {
    code: {
      lineNumbers: true
    }
  }
})