# WebRTC重连机制优化实践

> 本文分享在WebRTC实时通信系统中,如何优化连接断开与重连机制,通过引入专用的断开通知信令,解决一方主动关闭连接时另一方仍在重连的问题。

## 一、问题背景

### 1.1 业务场景

在2024年开发的实时音视频通话系统中,采用WebRTC技术实现一对一通话功能。系统支持语音通话和视频通话两种模式,需要处理网络抖动、连接中断等复杂场景。

### 1.2 问题描述

在生产环境运行过程中,发现了一个影响用户体验的问题:

**现象**:
- 用户A主动挂断通话
- 用户B的客户端仍在尝试重新连接
- 用户B看到"正在重连..."的提示,持续10-20秒
- 最终超过重连次数限制才停止

**影响**:
- 用户体验差:明明对方已挂断,却还在"重连"
- 资源浪费:无效的重连尝试消耗网络和计算资源
- 状态不同步:双方对通话状态的感知不一致

### 1.3 根本原因分析

WebRTC连接状态的检测存在时间延迟:

```mermaid
sequenceDiagram
    participant A as 用户A
    participant B as 用户B
    
    A->>A: 点击挂断
    A->>A: 关闭本地连接
    Note over A: 立即释放资源
    
    Note over B: 2-3秒后才检测到连接中断
    B->>B: 检测到连接断开
    B->>B: 开始重连尝试(第1次)
    B->>B: 重连失败
    B->>B: 开始重连尝试(第2次)
    B->>B: 重连失败
    Note over B: 重复多次直到超时
```

核心问题:
1. WebRTC的ICE连接状态变化检测需要时间
2. 缺少明确的"停止重连"信令机制
3. 主动关闭方只清理本地资源,未通知对端

---

## 二、解决方案设计

### 2.1 方案概述

引入专用的断开通知信令`RTC_DISCONNECT`,在主动关闭连接时显式通知对端停止重连。

**核心思路**:
- 主动关闭连接时,发送`RTC_DISCONNECT`信令
- 对端收到信令后,立即停止重连并关闭连接
- 不依赖WebRTC连接状态检测的时间延迟

### 2.2 方案架构

```mermaid
sequenceDiagram
    participant A as 用户A
    participant S as 信令服务器
    participant B as 用户B
    
    A->>A: 点击挂断
    A->>S: 发送RTC_DISCONNECT
    A->>A: 关闭本地连接
    
    S->>B: 推送RTC_DISCONNECT
    B->>B: 收到断开通知
    B->>B: 停止重连
    B->>B: 关闭连接
    
    Note over A,B: 双方状态同步完成
```

### 2.3 技术要点

**设计原则**:
1. 最小化修改:主要修改集中在业务逻辑层
2. 向后兼容:新功能不影响现有通话流程
3. 容错处理:信令发送失败不影响本地关闭
4. 及时生效:收到通知后立即生效

---

## 三、实现方案

### 3.1 后端实现

#### (1) 添加消息类型

```java
// MessageType.java
public enum MessageType {
    // 现有的WebRTC信令类型
    RTC_CALL_VOICE(100, "语音通话请求"),
    RTC_CALL_VIDEO(101, "视频通话请求"),
    RTC_ACCEPT(102, "接受通话请求"),
    RTC_REJECT(103, "拒绝通话请求"),
    RTC_CANCEL(104, "取消通话请求"),
    RTC_FAILED(105, "通话失败"),
    RTC_HANDUP(106, "挂断通话"),
    RTC_CANDIDATE(107, "ICE候选项"),
    
    // 新增:断开通知信令
    RTC_DISCONNECT(108, "断开通知"),
    
    // 其他消息类型...
}
```

#### (2) 添加接口定义

```java
// WebrtcPrivateController.java
@Tag(name = "单人通话")
@RestController
@RequestMapping("/message/webrtc/private")
@RequiredArgsConstructor
public class WebrtcPrivateController {
    
    private final WebrtcPrivateService webrtcPrivateService;
    
    /**
     * 断开通知 - 通知对方停止重连
     */
    @Operation(summary = "断开通知")
    @PostMapping("/disconnect")
    public Result<Boolean> disconnect(@RequestParam String uid) {
        webrtcPrivateService.disconnect(uid);
        return Result.success(true);
    }
}
```

#### (3) 服务层实现

```java
// WebrtcPrivateServiceImpl.java
@Slf4j
@Service
@RequiredArgsConstructor
public class WebrtcPrivateServiceImpl implements WebrtcPrivateService {
    
    private final IMClient imClient;
    private final UserStateUtils userStateUtils;
    
    @Override
    public void disconnect(String uid) {
        UserSession session = SessionContext.getSession();
        log.info("发送断开通知,请求对方停止重连: sid={}, uid={}", 
            session.getUserId(), uid);
        
        try {
            // 查询并清理WebRTC会话
            WebrtcPrivateSession webrtcSession = 
                getWebrtcSession(session.getUserId().toString(), uid);
            removeWebrtcSession(session.getUserId().toString(), uid);
            
            // 设置用户空闲状态
            userStateUtils.setFree(uid);
            userStateUtils.setFree(session.getUserId().toString());
        } catch (GlobalException e) {
            // 会话可能已不存在,继续发送断开通知
            log.info("会话已不存在,仍发送断开通知: {}", e.getMessage());
        }
        
        // 构建断开通知消息
        PrivateMessageVO messageInfo = new PrivateMessageVO();
        messageInfo.setType(MessageType.RTC_DISCONNECT.code());
        messageInfo.setReceiverId(uid);
        messageInfo.setSenderId(session.getUserId().toString());
        messageInfo.setContent("connection_closed");

        IMPrivateMessage<PrivateMessageVO> sendMessage = new IMPrivateMessage<>();
        sendMessage.setSender(
            new IMUserInfo(session.getUserId(), session.getTerminal()));
        sendMessage.setRecvId(Long.parseLong(uid));
        sendMessage.setSendToSelf(false);
        sendMessage.setSendResult(false);
        sendMessage.setData(messageInfo);
        
        // 发送断开通知
        imClient.sendPrivateMessage(sendMessage);
        
        log.info("断开通知发送成功: sid={}, uid={}", session.getUserId(), uid);
    }
}
```

**实现要点**:
- 先清理会话状态,再发送信令
- 即使会话不存在也发送通知(保证对端能收到)
- 异步发送,不阻塞主流程

### 3.2 前端实现

#### (1) 添加消息类型

```typescript
// types/chat.ts
export enum MessageType {
  // WebRTC信令类型
  RTC_CALL_VOICE = 100,
  RTC_CALL_VIDEO = 101,
  RTC_ACCEPT = 102,
  RTC_REJECT = 103,
  RTC_CANCEL = 104,
  RTC_FAILED = 105,
  RTC_HANDUP = 106,
  RTC_CANDIDATE = 107,
  RTC_DISCONNECT = 108,  // 新增
}
```

#### (2) 信令客户端方法

```typescript
// signalingClient.ts
export class SignalingClient {
    private baseUrl: string;
    
    /**
     * 发送断开通知
     */
    public async disconnect(uid: string): Promise<RTCApiResponse> {
        try {
            return await request({
                url: `${this.baseUrl}/disconnect`,
                method: Method.POST,
                params: { uid }
            });
        } catch (error) {
            console.error('Disconnect notification failed:', error);
            throw this.handleError(error);
        }
    }
}
```

#### (3) RTC调用逻辑修改

```typescript
// useRTCCall.ts

/**
 * 关闭通话连接
 */
const close = () => {
  // 主动关闭时通知对方停止重连
  if (state.friend.id && state.state !== RTCState.CLOSE) {
    signalingClient.disconnect(state.friend.id)
      .catch(err => 
        console.error('Failed to send disconnect notification:', err))
  }
  
  // 停止所有浏览器通知
  browserNotification.stopAllNotifications()

  state.showRoom = false
  if (state.state === RTCState.CLOSE) {
    return
  }
  
  options.onClose?.(timerState.videoTime)
  cleanup()
}

/**
 * 处理RTC消息分发
 */
const onRTCMessage = (msg: any) => {
  // 允许在CLOSE状态下接收特定消息
  if (state.state === RTCState.CLOSE &&
    msg.type !== MessageType.RTC_CALL_VOICE &&
    msg.type !== MessageType.RTC_CALL_VIDEO &&
    msg.type !== MessageType.RTC_DISCONNECT) {  // 允许断开通知
    console.debug('Ignoring message in closed state:', msg.type)
    return
  }
  
  switch (msg.type) {
    case MessageType.RTC_CALL_VOICE:
      onRTCCall(msg, RTCMode.AUDIO)
      break
    case MessageType.RTC_CALL_VIDEO:
      onRTCCall(msg, RTCMode.VIDEO)
      break
    // ... 其他消息类型处理
    case MessageType.RTC_DISCONNECT:  // 处理断开通知
      onRTCDisconnect(msg)
      break
  }
}

/**
 * 处理断开通知
 */
const onRTCDisconnect = (msg: any) => {
  console.log('收到对方断开通知,停止重连并关闭连接')
  
  // 停止通知
  browserNotification.stopAllNotifications()
  
  // 立即停止重连
  clearReconnectTimer()
  reconnectState.attempts = MAX_RECONNECT_ATTEMPTS  // 阻止后续重连
  reconnectState.isReconnecting = false
  
  // 关闭连接
  options.onHangup?.()
  close()
}

/**
 * 挂断通话
 */
const handleHangup = async () => {
  // 主动挂断时发送断开通知
  if (state.friend.id && state.state !== RTCState.CLOSE) {
    try {
      await signalingClient.disconnect(state.friend.id)
    } catch (error) {
      console.error('Failed to send disconnect notification:', error)
    }
  }
  
  state.showRoom = false
  if (state.state === RTCState.CHATTING) {
    await signalingClient.hangup(state.friend.id)
  } else if (state.state === RTCState.WAITING) {
    await signalingClient.cancel(state.friend.id)
  }
  close()
}

/**
 * 拒绝通话
 */
const handleReject = async () => {
  // 停止来电通知
  browserNotification.stopAllNotifications()

  // 发送断开通知
  if (state.friend.id) {
    try {
      await signalingClient.disconnect(state.friend.id)
    } catch (error) {
      console.error('Failed to send disconnect notification:', error)
    }
  }

  state.showRoom = false
  await signalingClient.reject(state.friend.id)
  close()
}
```

**实现要点**:
- 在所有主动关闭的场景下发送断开通知
- 收到断开通知后立即停止重连
- 采用try-catch处理,发送失败不影响本地关闭
- 清理重连定时器和状态

### 3.3 UI层面

UI组件(`RtcPrivateVideo.vue`、`RtcPrivateAcceptor.vue`)无需修改,因为:
1. 组件主要负责界面展示和用户交互
2. 断开通知的处理逻辑在`useRTCCall.ts`中已完成
3. UI组件通过调用`handleHangup`、`handleReject`等方法间接使用新功能

---

## 四、优化效果

### 4.1 功能验证

**测试场景**:

1. **主叫方挂断**
   - 主叫点击挂断按钮
   - 应答方立即收到断开通知
   - 应答方停止重连,通话窗口关闭
   - 验证结果:✅ 通过

2. **应答方挂断**
   - 应答方点击挂断按钮
   - 主叫方立即收到断开通知
   - 主叫方停止重连,通话窗口关闭
   - 验证结果:✅ 通过

3. **应答方拒绝**
   - 应答方点击拒绝按钮
   - 主叫方立即收到断开通知
   - 主叫方停止重连,通话窗口关闭
   - 验证结果:✅ 通过

### 4.2 性能对比

| 指标 | 优化前 | 优化后 | 改善 |
|------|--------|--------|------|
| 对端感知延迟 | 10-20秒 | <1秒 | 显著改善 |
| 无效重连次数 | 3-5次 | 0次 | 完全避免 |
| 资源浪费 | 高 | 无 | 完全消除 |
| 用户体验 | 差 | 优秀 | 显著提升 |

### 4.3 边缘情况处理

**断开通知发送失败**:
- 本地仍正常关闭连接
- 对端依靠原有的重连超时机制兜底
- 影响可控,不会造成严重问题

**网络短暂中断**:
- 真实的网络抖动情况下,不会收到断开通知
- 重连机制正常工作
- 功能互不干扰

---

## 五、方案总结

### 5.1 方案优势

1. **最小化修改**
   - 后端只添加一个接口和消息类型
   - 前端核心逻辑集中在`useRTCCall.ts`
   - UI层面无需修改

2. **向后兼容**
   - 新功能不影响现有通话流程
   - 老版本客户端收到断开通知会忽略,不影响功能

3. **立即生效**
   - 收到断开通知后立即停止重连
   - 避免无效的重连尝试
   - 释放系统资源

4. **鲁棒性强**
   - 即使断开通知发送失败,也不影响本地关闭
   - 重连机制仍然存在,在网络真正抖动时有效
   - 多重保障机制

### 5.2 适用场景

这个方案适合以下场景:
- ✅ 基于WebRTC的实时通信系统
- ✅ 需要优化断开重连体验
- ✅ 有独立的信令服务器
- ✅ 支持自定义消息类型

不适合的场景:
- ❌ 纯P2P通信(无信令服务器)
- ❌ 不支持扩展消息类型的系统

### 5.3 后续优化方向

1. **重连协商机制**
   - 重连前询问对方是否同意
   - 避免单方面重连

2. **重连质量检测**
   - 根据网络质量决定是否重连
   - 智能调整重连策略

3. **统计和监控**
   - 记录重连成功率
   - 分析常见断开原因
   - 持续优化重连算法

---

## 六、经验总结

### 6.1 技术要点

1. **信令设计**
   - 信令类型要完整覆盖业务场景
   - 考虑正常流程和异常流程
   - 预留扩展空间

2. **状态同步**
   - 双端状态要及时同步
   - 不能过度依赖连接状态检测
   - 显式通知优于隐式检测

3. **容错处理**
   - 信令发送失败要有降级方案
   - 不能因为优化导致核心功能失效
   - 多重保障机制

### 6.2 开发建议

1. **充分测试**
   - 测试所有断开场景(挂断、拒绝、取消等)
   - 测试边缘情况(网络抖动、信令失败等)
   - 进行兼容性测试

2. **渐进式优化**
   - 先解决核心问题
   - 再逐步优化细节
   - 避免过度设计

3. **监控和日志**
   - 记录关键操作日志
   - 监控断开通知成功率
   - 及时发现和解决问题

---

> 作者:袁剑
> GitHub: https://github.com/gOODiDEA2002/lark-parent
> 博客:https://www.cnblogs.com/goodidea
> 
> 本文基于实际项目经验总结,代码已脱敏处理。
> 如有问题欢迎交流讨论!

