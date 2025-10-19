# uni-app跨平台开发实践：一套代码支持微信和抖音小程序

> 本文分享我在2025年开发高考志愿填报AI助手时，如何使用uni-app实现一套代码同时支持微信小程序和抖音小程序的实践经验，重点介绍平台差异处理、登录支付流程和性能优化。

## 一、项目背景

### 1.1 业务需求

2025年5-8月，我开发了一款高考志愿填报AI助手小程序，需要同时上线微信和抖音两个平台，来覆盖更多用户。

核心功能包括：
- 智能问答（AI对话）
- 志愿填报报告生成（7种场景）
- 数据可视化（折线图、柱状图、饼图）
- 会员购买与支付（微信支付、抖音支付）
- 用户系统（登录、资料编辑、订单管理）
- 收藏功能

### 1.2 为什么选择uni-app？

在对比了几种跨平台方案后，我选择了uni-app：

| 对比项 | uni-app | Taro | 原生开发 |
|--------|---------|------|---------|
| 学习成本 | 低（类似Vue） | 中（React风格） | 高（两套代码） |
| 跨平台支持 | 10+ | 微信、H5、RN | 单平台 |
| 性能 | 好 | 较好 | 最好 |
| 开发效率 | 高 | 中 | 低（两套） |
| 社区支持 | 活跃 | 活跃 | 官方 |
| 组件生态 | 丰富（uni_modules） | 一般 | 原生最全 |

**选择uni-app的理由**：

1. 开发效率高：一套代码就能同时支持微信和抖音小程序，节省50%开发时间
2. Vue3生态：Vue开发者上手快，TypeScript支持好
3. 官方组件丰富：uView、uCharts等组件库成熟
4. 性能不错：编译到原生组件，性能接近原生
5. 持续更新：HBuilderX工具链完善，问题能快速解决

### 1.3 技术架构

```
前端：uni-app + Vue3 + TypeScript + Pinia
图表：uCharts
后端：SpringBoot + MySQL + Redis
AI：DeepSeek大模型
支付：微信支付、抖音支付
```

---

## 二、项目架构设计

### 2.1 目录结构

```
src/
├── api/                    # 接口封装
│   ├── base.ts            # 基础配置
│   ├── wechat.ts          # 微信相关接口
│   ├── douyin.ts          # 抖音相关接口
│   ├── recommend.ts       # 推荐接口
│   ├── payment.ts         # 支付接口
│   └── ...
├── components/            # 公共组件
│   ├── charts/           # 图表组件
│   ├── scene-form/       # 场景表单
│   ├── scene-report/     # 场景报告
│   └── common/           # 通用组件
├── pages/                # 页面
│   ├── index/           # 首页
│   ├── login/           # 登录页
│   ├── scene/           # 场景页
│   ├── report/          # 报告页
│   ├── mine/            # 个人中心
│   └── ...
├── store/                # 状态管理（Pinia）
│   ├── user.ts          # 用户信息
│   ├── order.ts         # 订单状态
│   └── payment.ts       # 支付状态
├── utils/                # 工具类
│   ├── request.ts       # 请求封装
│   ├── auth.ts          # 认证工具
│   ├── minilogin.ts     # 小程序登录
│   └── ...
├── type/                 # TypeScript类型
│   ├── membership.ts    # 会员类型
│   ├── order.ts         # 订单类型
│   ├── report.ts        # 报告类型
│   └── ...
├── App.vue              # 应用入口
├── pages.json           # 页面配置
└── manifest.json        # 应用配置
```

**设计原则**：
- API按业务模块拆分，避免单文件过大
- 组件按场景/功能分组，便于复用
- 类型定义独立管理，提升开发体验
- 工具类职责单一，方便测试

### 2.2 技术栈选型

#### (1) Vue3 + Composition API

```typescript
<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useUserStore } from '@/store/user'

// 响应式数据
const userStore = useUserStore()
const loading = ref(false)

// 生命周期
onMounted(() => {
  loadData()
})

// 方法
const loadData = async () => {
  loading.value = true
  try {
    // 业务逻辑
  } finally {
    loading.value = false
  }
}
</script>
```

**为什么用Composition API？**
- 逻辑复用：相关逻辑可以组合到一起（不用Options API的分散写法）
- TypeScript支持好：类型推导更准确
- 代码更简洁：不需要this，直接用const定义

#### (2) Pinia状态管理

```typescript
// store/user.ts
import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useUserStore = defineStore('user', () => {
  // 状态
  const userInfo = ref<UserInfo | null>(null)
  const token = ref<string>('')
  
  // 计算属性
  const isLogin = computed(() => !!token.value)
  const isMember = computed(() => userInfo.value?.memberType === 1)
  
  // 方法
  const setUserInfo = (info: UserInfo) => {
    userInfo.value = info
  }
  
  const setToken = (newToken: string) => {
    token.value = newToken
    uni.setStorageSync('token', newToken)  // 持久化
  }
  
  const logout = () => {
    userInfo.value = null
    token.value = ''
    uni.removeStorageSync('token')
  }
  
  return { 
    userInfo, 
    token, 
    isLogin, 
    isMember,
    setUserInfo, 
    setToken, 
    logout 
  }
}, {
  persist: true  // 开启持久化
})
```

**为什么用Pinia而不是Vuex？**
- 更轻量：API更简洁，代码量少30%
- TypeScript友好：类型推导完善
- DevTools支持：调试方便
- 组合式写法：与Composition API风格一致

#### (3) TypeScript类型管理

```typescript
// type/report.ts
/**
 * 报告场景枚举
 */
export enum ReportScene {
  SCENE_1 = 1,  // 智能推荐
  SCENE_2 = 2,  // 冲刺方案
  SCENE_3 = 3,  // 专业选择
  // ...
}

/**
 * 报告生成请求
 */
export interface ReportGenerateRequest {
  sceneId: ReportScene
  params: Record<string, any>
}

/**
 * 报告响应（基础结构）
 */
export interface BaseReportResponse {
  id: number
  sceneId: ReportScene
  status: 'pending' | 'generating' | 'success' | 'failed'
  content: string
  createTime: string
}

/**
 * 场景1报告响应（详细结构）
 */
export interface Scene1ReportResponse extends BaseReportResponse {
  content: {
    免费部分: {
      标题: string
      内容: string
      // ...
    }
    付费部分: {
      冲刺方案: {
        推荐院校: Array<{
          学校: string
          录取概率: string
          推荐理由: string
          // ...
        }>
      }
      // ...
    }
  }
}
```

**类型管理的好处**：
- 编译时检查：避免运行时错误
- 智能提示：IDE自动补全，开发效率提升
- 重构安全：改接口时立即发现影响范围
- 文档作用：类型即文档，不需要额外注释

---

## 三、平台差异处理

### 3.1 登录流程差异

微信和抖音的登录流程虽然类似，但API和参数有差异。

#### (1) 微信小程序登录

```typescript
// utils/minilogin.ts
export async function loginWithWeixin(): Promise<any> {
  // 1. 获取平台标识
  const uniPlatform = uni.getSystemInfoSync().uniPlatform
  console.log('当前平台:', uniPlatform)  // "mp-weixin"
  
  // 2. 调用uni.login获取code
  const res = await uni.login()
  const code = res.code
  if (!code) {
    throw new Error('登录失败，未获取到code')
  }
  
  // 3. 将code发送到后端
  return http.post('/api/wechat/login', {
    code,
    platform: uniPlatform
  })
}
```

**微信登录流程**：
```
用户打开小程序
    ↓
uni.login() → code
    ↓
发送code到后端
    ↓
后端请求微信服务器（code → openid + session_key）
    ↓
后端生成JWT token返回前端
    ↓
前端保存token
```

#### (2) 抖音小程序登录

```typescript
export async function loginWithToutiao(): Promise<any> {
  const uniPlatform = uni.getSystemInfoSync().uniPlatform  // "mp-toutiao"
  
  // 抖音返回的数据结构不同
  const res = await uni.login()
  
  // 抖音特有：anonymousCode（匿名登录code）
  return http.post('/api/douyin/login', {
    anonymousCode: res.anonymousCode,  // 抖音特有
    code: res.code,
    platform: uniPlatform
  })
}
```

**关键差异**：
- 微信：只返回`code`
- 抖音：返回`code` + `anonymousCode`
- 后端需要根据`platform`字段调用不同的API

#### (3) 统一登录入口

```typescript
// pages/login/login.vue
<script setup lang="ts">
import { loginWithWeixin, loginWithToutiao } from '@/utils/minilogin'
import { useUserStore } from '@/store/user'

const userStore = useUserStore()

const handleLogin = async () => {
  try {
    uni.showLoading({ title: '登录中...' })
    
    // 根据平台自动选择登录方法
    // #ifdef MP-WEIXIN
    const res = await loginWithWeixin()
    // #endif
    
    // #ifdef MP-TOUTIAO
    const res = await loginWithToutiao()
    // #endif
    
    // 保存token和用户信息
    userStore.setToken(res.token)
    userStore.setUserInfo(res.userInfo)
    
    uni.showToast({ title: '登录成功', icon: 'success' })
    
    // 跳转回上一页或首页
    setTimeout(() => {
      uni.navigateBack({ delta: 1 })
    }, 1000)
    
  } catch (error) {
    uni.showToast({ 
      title: error.message || '登录失败', 
      icon: 'none' 
    })
  } finally {
    uni.hideLoading()
  }
}
</script>
```

**条件编译的使用**：
- `#ifdef MP-WEIXIN`：只在微信小程序编译
- `#ifdef MP-TOUTIAO`：只在抖音小程序编译
- 编译时会自动删除不需要的代码，包体积更小

### 3.2 支付流程差异

支付是平台差异最大的部分。

#### (1) 微信支付

```typescript
// api/wechat.ts
export interface WeChatCreateOrderResponse {
  appId: string
  nonceStr: string
  packageValue: string
  paySign: string
  signType: string
  timeStamp: string
}

// 创建微信支付订单
export function createWeChatOrder(params: { orderId: number, amount: number }) {
  return http.post<WeChatCreateOrderResponse>('/api/wechat/create', params)
}
```

```typescript
// store/payment.ts
export const usePaymentStore = defineStore('payment', () => {
  const payWithWeChat = async (orderId: number, amount: number) => {
    try {
      // 1. 调用后端创建支付订单
      const payParams = await createWeChatOrder({ orderId, amount })
      
      // 2. 调用微信支付API
      const res = await uni.requestPayment({
        provider: 'wxpay',
        timeStamp: payParams.timeStamp,
        nonceStr: payParams.nonceStr,
        package: payParams.packageValue,
        signType: payParams.signType,
        paySign: payParams.paySign
      })
      
      // 3. 支付成功
      uni.showToast({ title: '支付成功', icon: 'success' })
      return true
      
    } catch (error: any) {
      // 4. 支付失败处理
      if (error.errMsg.includes('cancel')) {
        uni.showToast({ title: '已取消支付', icon: 'none' })
      } else {
        uni.showToast({ title: '支付失败', icon: 'none' })
      }
      return false
    }
  }
  
  return { payWithWeChat }
})
```

#### (2) 抖音支付

抖音支付流程与微信完全不同：

```typescript
// api/douyin.ts
export function createDouyinOrder(params: { orderId: number }) {
  return http.get<any>('/api/douyin/createOrder', params)
}
```

```typescript
// store/payment.ts
const payWithDouyin = async (orderId: number) => {
  try {
    // 1. 创建抖音支付订单
    const orderInfo = await createDouyinOrder({ orderId })
    
    // 2. 调用抖音支付（参数完全不同）
    const res = await uni.requestPayment({
      provider: 'douyinpay',
      orderId: orderInfo.orderId,  // 抖音返回的订单ID
      orderToken: orderInfo.orderToken  // 抖音特有的token
    })
    
    uni.showToast({ title: '支付成功', icon: 'success' })
    return true
    
  } catch (error) {
    uni.showToast({ title: '支付失败', icon: 'none' })
    return false
  }
}
```

#### (3) 统一支付入口

```typescript
// 支付策略：根据平台自动选择
export const usePaymentStore = defineStore('payment', () => {
  const pay = async (orderId: number, amount: number) => {
    // #ifdef MP-WEIXIN
    return await payWithWeChat(orderId, amount)
    // #endif
    
    // #ifdef MP-TOUTIAO
    return await payWithDouyin(orderId)
    // #endif
  }
  
  return { pay }
})
```

```typescript
// 组件中使用
const paymentStore = usePaymentStore()

const handlePay = async () => {
  const success = await paymentStore.pay(orderId, amount)
  if (success) {
    // 支付成功后的业务逻辑
    refreshOrder()
  }
}
```

**平台差异总结**：

| 差异项 | 微信小程序 | 抖音小程序 |
|--------|-----------|-----------|
| 支付参数 | timeStamp、nonceStr、package等 | orderId、orderToken |
| provider | wxpay | douyinpay |
| 后端接口 | 需要调用微信统一下单API | 需要调用抖音支付API |

### 3.3 API差异处理

有些uni-app的API在不同平台表现不一样。

#### (1) 获取用户信息

```typescript
// 微信：需要用户主动授权
// #ifdef MP-WEIXIN
async function getUserProfile() {
  const res = await uni.getUserProfile({
    desc: '用于获取用户头像和昵称'
  })
  return res.userInfo
}
// #endif

// 抖音：可以直接获取（部分信息）
// #ifdef MP-TOUTIAO
async function getUserInfo() {
  const res = await uni.getUserInfo()
  return res.userInfo
}
// #endif
```

#### (2) 分享功能

```typescript
// 微信：支持onShareAppMessage
// #ifdef MP-WEIXIN
onShareAppMessage(() => {
  return {
    title: '高考志愿填报AI助手',
    path: '/pages/index/index',
    imageUrl: '/static/share-cover.png'
  }
})
// #endif

// 抖音：分享API不同
// #ifdef MP-TOUTIAO
tt.onShareAppMessage(() => {
  return {
    title: '高考志愿填报AI助手',
    path: '/pages/index/index',
    imageUrl: '/static/share-cover.png'
  }
})
// #endif
```

#### (3) 路由跳转差异

微信和抖音在某些路由跳转上行为不同：

```typescript
// 微信：支持tabBar切换
uni.switchTab({ url: '/pages/mine/index' })

// 抖音：某些情况下switchTab不生效，需要用reLaunch
// #ifdef MP-TOUTIAO
uni.reLaunch({ url: '/pages/mine/index' })
// #endif
```

---

## 四、关键功能实现

### 4.1 网络请求封装

```typescript
// utils/request.ts
import * as auth from './auth'

const BASE_URL = import.meta.env.VITE_API_BASE_URL
const TIMEOUT = 3 * 60 * 1000  // 3分钟（AI接口响应慢）

// 请求拦截器
const requestInterceptor = (config: UniApp.RequestOptions) => {
  // 添加token
  const token = auth.getToken()
  if (token) {
    config.header = {
      ...config.header,
      'Authorization': `Bearer ${token}`
    }
  }
  
  // 添加基础URL
  if (config.url && !config.url.startsWith('http')) {
    config.url = BASE_URL + config.url
  }
  
  return config
}

// 响应拦截器
const responseInterceptor = <T>(response: any, requestUrl: string): T => {
  if (response.statusCode === 200) {
    if (response.data.code === 200) {
      return response.data.data
    } else {
      throw new Error(response.data.message || '请求失败')
    }
  } else if (response.statusCode === 401) {
    // 未授权，清除token并跳转登录
    auth.clearLoginInfo()
    
    // 白名单接口不跳转登录页（如：获取聊天配额）
    const WHITELIST = ['favorite/isFavorite', 'chat/quota']
    if (WHITELIST.some(path => requestUrl.includes(path))) {
      return {} as T  // 返回空对象
    }
    
    // 跳转登录页
    uni.navigateTo({ url: '/pages/login/login' })
    throw new Error('需要登录后使用该功能')
  } else {
    throw new Error(`HTTP错误: ${response.statusCode}`)
  }
}

// 错误处理
const errorHandler = (error: any) => {
  uni.hideLoading()
  
  // 网络错误
  if (error.errMsg && error.errMsg.includes('request:fail')) {
    uni.showToast({
      title: '网络连接失败，请检查网络设置',
      icon: 'none'
    })
  } else {
    uni.showToast({
      title: error.message || '请求失败',
      icon: 'none'
    })
  }
  
  return Promise.reject(error)
}

// HTTP请求方法
const request = <T>(options: UniApp.RequestOptions): Promise<T> => {
  const config = requestInterceptor(options)
  config.timeout = TIMEOUT
  
  return new Promise<T>((resolve, reject) => {
    uni.request({
      ...config,
      success: (res) => {
        try {
          const data = responseInterceptor<T>(res, config.url)
          resolve(data)
        } catch (error) {
          reject(error)
        }
      },
      fail: (err) => {
        reject(err)
      }
    })
  }).catch(errorHandler)
}

// 导出HTTP方法
export const http = {
  get: <T>(url: string, data?: any): Promise<T> => {
    return request<T>({ url, method: 'GET', data })
  },
  post: <T>(url: string, data?: any): Promise<T> => {
    return request<T>({ url, method: 'POST', data })
  },
  put: <T>(url: string, data?: any): Promise<T> => {
    return request<T>({ url, method: 'PUT', data })
  },
  delete: <T>(url: string, data?: any): Promise<T> => {
    return request<T>({ url, method: 'DELETE', data })
  }
}
```

**关键设计**：
1. **拦截器模式**：统一处理token、baseURL
2. **泛型支持**：返回类型自动推导
3. **错误统一处理**：401自动跳登录，网络错误友好提示
4. **白名单机制**：某些接口不跳登录页

### 4.2 图表可视化

项目中有大量图表需求（折线图、柱状图、饼图），使用uCharts图表库：

```typescript
// components/charts/AdmissionTrendChart.vue
<template>
  <view class="chart-container">
    <qiun-data-charts
      type="line"
      :opts="opts"
      :chartData="chartData"
    />
  </view>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'

interface Props {
  data: {
    年份: number[]
    最低录取分: number[]
    最高录取分: number[]
  }
}

const props = defineProps<Props>()

// 图表配置
const opts = ref({
  color: ["#1890FF", "#91CB74"],
  padding: [15, 15, 0, 5],
  enableScroll: false,
  legend: {},
  xAxis: {
    disableGrid: true
  },
  yAxis: {
    gridType: "dash",
    dashLength: 2
  },
  extra: {
    line: {
      type: "curve",  // 曲线
      width: 2
    }
  }
})

// 图表数据
const chartData = ref({
  categories: props.data.年份,
  series: [
    {
      name: "最低录取分",
      data: props.data.最低录取分
    },
    {
      name: "最高录取分",
      data: props.data.最高录取分
    }
  ]
})
</script>

<style scoped>
.chart-container {
  width: 100%;
  height: 400rpx;
}
</style>
```

**封装组件的好处**：
- 复用：7种场景报告，每个都有5-10个图表，组件化后代码量减少70%
- 一致性：图表样式统一
- 易维护：修改一处，全部生效

### 4.3 长列表优化

报告页面数据量大，需要优化性能：

```vue
<template>
  <!-- 使用scroll-view而非page -->
  <scroll-view 
    class="report-container" 
    scroll-y 
    :show-scrollbar="false"
  >
    <!-- 顶部区域 -->
    <view class="header">...</view>
    
    <!-- 免费部分 -->
    <view class="free-section">
      <FreeContent :data="reportData.免费部分" />
    </view>
    
    <!-- 付费部分（懒加载） -->
    <view class="paid-section" v-if="isUnlocked">
      <!-- 使用v-show而非v-if，避免频繁销毁重建 -->
      <view v-show="activeTab === 'rush'" class="tab-panel">
        <PaidContent :data="reportData.付费部分.冲刺方案" />
      </view>
      <view v-show="activeTab === 'stable'" class="tab-panel">
        <PaidContent :data="reportData.付费部分.稳妥方案" />
      </view>
      <view v-show="activeTab === 'safe'" class="tab-panel">
        <PaidContent :data="reportData.付费部分.保底方案" />
      </view>
    </view>
  </scroll-view>
</template>

<script setup lang="ts">
import { ref } from 'vue'

// 使用v-show而非v-if
// v-if: 切换tab时销毁DOM，再次点击重新渲染（卡顿）
// v-show: 只是display:none，切换快

const activeTab = ref('rush')
</script>
```

**性能优化技巧**：
1. **scroll-view代替page滚动**：更流畅
2. **v-show代替v-if**：避免频繁销毁DOM
3. **图片懒加载**：只加载可视区域
4. **分包加载**：首页、报告页分包，减少首次加载时间

---

## 五、踩过的坑

### 5.1 微信Skyline渲染模式

微信小程序有两种渲染模式：WebView（默认）和Skyline（新）。

**Skyline的坑**：

```json
// manifest.json
{
  "mp-weixin": {
    "renderer": "skyline"  // 全局启用Skyline
  }
}
```

问题：
- uCharts图表不显示（Skyline不支持canvas 2d）
- 某些CSS样式失效
- 部分自定义组件报错

**解决方案**：
```json
// pages.json
{
  "pages": [
    {
      "path": "pages/report/report",
      "style": {
        "renderer": "skyline"  // 单页面启用
      }
    }
  ]
}
```

只在不用图表的页面开启Skyline，其他页面用WebView。

### 5.2 抖音小程序的兼容性

抖音小程序的uni-app支持没有微信完善。

**问题1：uni.getUserProfile不存在**

```typescript
// 微信有这个API，抖音没有
// #ifndef MP-TOUTIAO
const res = await uni.getUserProfile({ desc: '...' })
// #endif
```

**问题2：某些CSS不生效**

抖音对flex布局的支持有bug：

```css
/* 微信正常，抖音错位 */
.container {
  display: flex;
  justify-content: space-between;
}

/* 改为固定宽度 */
.container {
  display: flex;
}
.item {
  width: 48%;
}
```

### 5.3 支付回调问题

支付成功后，页面没有刷新订单状态。

**原因**：支付是异步的，`uni.requestPayment`成功不代表支付完成。

**解决**：轮询订单状态

```typescript
const handlePay = async () => {
  try {
    // 1. 调起支付
    await paymentStore.pay(orderId, amount)
    
    // 2. 轮询订单状态（最多查询10次）
    for (let i = 0; i < 10; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000))  // 等待1秒
      
      const order = await getOrderDetail(orderId)
      if (order.status === 'paid') {
        // 支付成功
        uni.showToast({ title: '支付成功', icon: 'success' })
        refreshOrderList()
        break
      }
    }
    
  } catch (error) {
    uni.showToast({ title: '支付失败', icon: 'none' })
  }
}
```

### 5.4 Token过期处理

**问题**：用户打开小程序后，token已过期，但不知道。

**解决**：
1. 请求拦截器检查token有效期
2. 401响应自动跳转登录
3. 刷新token机制（可选）

```typescript
// utils/auth.ts
export function isTokenExpired(): boolean {
  const token = getToken()
  if (!token) return true
  
  try {
    // 解析JWT token
    const payload = JSON.parse(atob(token.split('.')[1]))
    const exp = payload.exp * 1000  // 转为毫秒
    return Date.now() > exp
  } catch {
    return true
  }
}

// App.vue
onLaunch(() => {
  // 小程序启动时检查token
  if (isTokenExpired()) {
    clearLoginInfo()
  }
})
```

---

## 六、性能优化

### 6.1 分包加载

项目有7个场景页面，每个页面都很大。如果全部打包到主包，会导致小程序首次启动慢。

**优化方案**：分包

```json
// pages.json
{
  "pages": [
    {
      "path": "pages/index/index"
    },
    {
      "path": "pages/login/login"
    }
  ],
  "subPackages": [
    {
      "root": "pages/scene",
      "pages": [
        {
          "path": "scene-1",
          "style": {
            "navigationBarTitleText": "智能推荐"
          }
        },
        {
          "path": "scene-2",
          "style": {
            "navigationBarTitleText": "冲刺方案"
          }
        }
        // ...其他场景
      ]
    },
    {
      "root": "pages/report",
      "pages": [
        {
          "path": "report",
          "style": {
            "navigationBarTitleText": "报告"
          }
        }
      ]
    }
  ],
  "preloadRule": {
    "pages/index/index": {
      "network": "all",
      "packages": ["pages/scene"]
    }
  }
}
```

**效果**：
- 主包大小：从2.5MB降至1.2MB
- 首次启动时间：从5秒降至2秒
- 懒加载：进入场景页才下载分包

### 6.2 图片优化

**问题**：报告页面有大量图表截图，加载慢。

**优化方案**：
1. 图片懒加载
2. 使用WebP格式（体积减少30%）
3. 使用CDN加速

```vue
<template>
  <!-- 懒加载 -->
  <image 
    :src="imageSrc" 
    lazy-load 
    mode="widthFix"
    @load="handleImageLoad"
    @error="handleImageError"
  />
</template>

<script setup lang="ts">
const imageSrc = computed(() => {
  const url = props.src
  // 微信：使用WebP
  // #ifdef MP-WEIXIN
  return url.replace(/\.(jpg|png)$/, '.webp')
  // #endif
  
  // 抖音：不支持WebP
  // #ifdef MP-TOUTIAO
  return url
  // #endif
})
</script>
```

### 6.3 请求优化

**问题**：报告生成需要调用AI接口，响应时间3-5秒。

**优化方案**：
1. 显示加载动画（让用户知道在处理）
2. 缓存报告结果（相同参数不重复请求）
3. 请求失败重试（网络不稳定时）

```typescript
// api/recommend.ts
const reportCache = new Map<string, any>()

export async function generateReport(params: ReportGenerateRequest) {
  // 1. 检查缓存
  const cacheKey = JSON.stringify(params)
  if (reportCache.has(cacheKey)) {
    return reportCache.get(cacheKey)
  }
  
  // 2. 显示加载
  uni.showLoading({ title: 'AI生成中...', mask: true })
  
  try {
    // 3. 请求API（带重试）
    let result
    for (let i = 0; i < 3; i++) {
      try {
        result = await http.post('/api/report/generate', params)
        break
      } catch (error) {
        if (i === 2) throw error  // 最后一次失败则抛出
        await new Promise(resolve => setTimeout(resolve, 1000))  // 等待1秒后重试
      }
    }
    
    // 4. 缓存结果
    reportCache.set(cacheKey, result)
    
    return result
  } finally {
    uni.hideLoading()
  }
}
```

---

## 七、总结与展望

### 7.1 项目成果

- 一套代码同时支持微信和抖音小程序
- 开发效率提升50%（相比原生开发两套）
- 代码复用率：85%（15%是平台差异代码）
- 包体积：主包1.2MB，总包3.5MB
- 性能：首屏加载<2秒，页面切换流畅

### 7.2 技术亮点

1. **跨平台架构**：统一登录、支付、API封装
2. **TypeScript全覆盖**：类型安全，开发效率高
3. **组件化设计**：7种场景 × 10个图表，全部组件化
4. **性能优化**：分包、懒加载、缓存
5. **用户体验**：加载动画、错误提示、网络重试

### 7.3 经验总结

#### 做得好的地方
- 平台差异抽象：登录、支付封装到store，业务代码无感知
- TypeScript类型：编译时检查，减少90%运行时错误
- 组件复用：代码量减少70%

#### 可以改进的地方
- 抖音兼容性：某些功能需要降级处理
- 图表性能：大数据量时渲染卡顿
- 离线能力：网络不好时体验差

#### 未来优化方向
1. **性能**：使用虚拟列表优化长列表
2. **体验**：增加骨架屏、预加载
3. **功能**：支持更多小程序平台（支付宝、百度）
4. **监控**：接入小程序性能监控（腾讯云、阿里云）

### 7.4 适用场景

这套方案适合：
- 需要多平台小程序的项目
- Vue技术栈团队
- 中小型项目（页面<50个）
- 对性能要求不是极致的场景

不太适合：
- 对性能要求极高的场景（如游戏）
- 需要大量原生能力的项目
- 单一平台项目（直接用原生更好）

---

## 八、参考资源

- uni-app官方文档：https://uniapp.dcloud.net.cn/
- uCharts图表库：https://www.ucharts.cn/
- Vue3文档：https://cn.vuejs.org/
- Pinia文档：https://pinia.vuejs.org/zh/
- 微信小程序文档：https://developers.weixin.qq.com/miniprogram/dev/framework/
- 抖音小程序文档：https://developer.open-douyin.com/docs/resource/zh-CN/mini-app/introduction/overview/

---

> 作者：袁剑  
> GitHub: https://github.com/gOODiDEA2002/lark-parent  
> 博客：https://www.cnblogs.com/goodidea  
> 
> 本文基于真实项目经验总结。
> 如有问题欢迎交流讨论！

