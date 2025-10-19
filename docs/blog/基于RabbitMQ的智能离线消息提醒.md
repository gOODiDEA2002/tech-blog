# 基于RabbitMQ的智能离线消息提醒系统

> 本文分享如何基于RabbitMQ的延时队列和Redis的缓存机制,设计并实现一套智能化的离线消息提醒系统,避免消息骚扰的同时提升用户体验。

## 一、业务背景

### 1.1 问题描述

在电商SaaS平台中,供应商和采购商之间需要频繁沟通。当用户离线时,系统需要通过短信通知用户查看新消息。但在实际运营中,出现了以下问题:

**典型场景**:
- 用户离线期间收到大量消息(如100条)
- 传统做法:每条消息都触发一次短信通知
- 问题:用户收到100条短信,严重骚扰用户

**核心痛点**:
1. **消息风暴**: 短时间内大量消息导致短信轰炸
2. **成本浪费**: 每条短信0.05元,100条=5元
3. **用户体验差**: 用户感到被骚扰,投诉率上升
4. **效果不佳**: 过多短信导致用户麻木,不再查看

### 1.2 解决方案

设计一套"智能合并"的离线消息提醒机制:

**核心思路**:
- 用户离线后收到首条消息时,不立即发送短信
- 启动一个延时任务(如5分钟)
- 延时期间继续接收消息,累计消息数量
- 延时到期后,只发送一条汇总短信:"您有N条未读消息"

**收益**:
- 短信数量从100条降为1条
- 成本降低99%
- 用户体验大幅提升
- 消息到达率提升

---

## 二、系统架构设计

### 2.1 整体架构

```mermaid
graph TB
    subgraph 消息发送端
        A[业务系统] --> |发送消息| B[消息服务]
    end
    
    subgraph 消息处理层
        B --> C{用户在线?}
        C --> |在线| D[WebSocket推送]
        C --> |离线| E[离线消息处理]
    end
    
    subgraph 延时提醒层
        E --> F{首次离线消息?}
        F --> |是| G[延时队列<br/>5分钟]
        F --> |否| H[累加计数器]
        G --> |延时到期| I[触发提醒]
        H --> |更新Redis| J[(Redis计数器)]
    end
    
    subgraph 短信发送层
        I --> K{检查计数器}
        K --> |有未读| L[发送短信]
        K --> |已读完| M[取消发送]
        L --> N[短信网关]
    end
    
    D --> O[客户端]
    N --> O
```

**架构说明**:
- **Redis**: 存储用户未读消息计数和标识
- **RabbitMQ**: 延时队列,实现5分钟后触发提醒
- **短信网关**: 腾讯云SMS服务

### 2.2 核心组件

#### (1) Redis数据结构

| Key | 数据结构 | 说明 | TTL |
|-----|----------|------|-----|
| `offline_msg:pending:{userId}` | String | 标识该用户已在延时队列中 | 10分钟 |
| `offline_msg:count:{userId}` | String | 未读消息计数 | 10分钟 |
| `offline_msg:sms_sent:{userId}` | String | 防重复发送短信 | 1小时 |

**示例**:
```redis
# 标识用户12345已在延时队列中
SET offline_msg:pending:12345 "1" EX 600

# 未读消息计数
SET offline_msg:count:12345 15 EX 600

# 防重复发送
SET offline_msg:sms_sent:12345 "1" EX 3600
```

#### (2) RabbitMQ延时队列

```java
/**
 * 延时队列配置
 */
@Configuration
public class OfflineMessageQueueConfig {
    
    public static final String EXCHANGE_DELAY = "offline_message_delay";
    public static final String QUEUE_DELAY = "offline_message_delay_queue";
    public static final String ROUTING_KEY_DELAY = "offline.message.delay";
    
    /**
     * 延时交换机(x-delayed-message类型)
     */
    @Bean
    public CustomExchange delayExchange() {
        Map<String, Object> args = new HashMap<>();
        args.put("x-delayed-type", "direct");
        return new CustomExchange(EXCHANGE_DELAY, "x-delayed-message", true, false, args);
    }
    
    /**
     * 延时队列
     */
    @Bean
    public Queue delayQueue() {
        return QueueBuilder.durable(QUEUE_DELAY)
            .withArgument("x-message-ttl", 600000)  // 最大TTL 10分钟
            .build();
    }
    
    /**
     * 绑定关系
     */
    @Bean
    public Binding delayBinding() {
        return BindingBuilder.bind(delayQueue())
            .to(delayExchange())
            .with(ROUTING_KEY_DELAY)
            .noargs();
    }
}
```

---

## 三、核心功能实现

### 3.1 离线消息处理流程

```mermaid
sequenceDiagram
    participant S as 消息发送者
    participant M as 消息服务
    participant O as 在线状态服务
    participant R as Redis
    participant Q as RabbitMQ延时队列
    participant N as 短信服务
    
    S->>M: 发送消息
    M->>O: 检查接收者在线状态
    O-->>M: 用户离线
    
    M->>R: 检查pending标识
    
    alt 首次离线消息
        R-->>M: pending不存在
        M->>R: 设置pending=1
        M->>R: 设置count=1
        M->>Q: 发送延时消息(5分钟)
    else 已有延时任务
        R-->>M: pending存在
        M->>R: count递增
    end
    
    Note over Q: 等待5分钟
    
    Q->>N: 延时到期,触发提醒
    N->>R: 检查count
    R-->>N: count=15
    N->>R: 删除pending和count
    N->>用户: 发送短信"您有15条未读消息"
```

### 3.2 离线消息接收处理

```java
@Service
@RequiredArgsConstructor
@Slf4j
public class OfflineMessageServiceImpl implements OfflineMessageService {
    
    private final RedisTemplate<String, String> redisTemplate;
    private final RabbitTemplate rabbitTemplate;
    private final UserOnlineService userOnlineService;
    
    private static final String KEY_PENDING = "offline_msg:pending:";
    private static final String KEY_COUNT = "offline_msg:count:";
    private static final int DELAY_MINUTES = 5;
    
    /**
     * 处理离线消息
     */
    @Override
    public void handleOfflineMessage(Long userId, Long messageId, String content) {
        // 确认用户确实离线
        if (userOnlineService.isUserOnline(userId)) {
            log.debug("用户{}在线,无需离线提醒", userId);
            return;
        }
        
        String pendingKey = KEY_PENDING + userId;
        String countKey = KEY_COUNT + userId;
        
        // 检查是否已有延时任务
        Boolean hasPendingTask = redisTemplate.hasKey(pendingKey);
        
        if (Boolean.TRUE.equals(hasPendingTask)) {
            // 已有延时任务,只递增计数
            redisTemplate.opsForValue().increment(countKey);
            log.debug("用户{}已有延时任务,消息计数递增", userId);
            
        } else {
            // 首次离线消息,创建延时任务
            createDelayedReminder(userId);
            log.info("用户{}首次离线消息,创建延时提醒任务", userId);
        }
    }
    
    /**
     * 创建延时提醒任务
     */
    private void createDelayedReminder(Long userId) {
        String pendingKey = KEY_PENDING + userId;
        String countKey = KEY_COUNT + userId;
        
        // 设置标识和初始计数
        redisTemplate.opsForValue().set(pendingKey, "1", 10, TimeUnit.MINUTES);
        redisTemplate.opsForValue().set(countKey, "1", 10, TimeUnit.MINUTES);
        
        // 发送延时消息
        OfflineReminderEvent event = OfflineReminderEvent.builder()
            .userId(userId)
            .createTime(System.currentTimeMillis())
            .delayMinutes(DELAY_MINUTES)
            .build();
        
        rabbitTemplate.convertAndSend(
            OfflineMessageQueueConfig.EXCHANGE_DELAY,
            OfflineMessageQueueConfig.ROUTING_KEY_DELAY,
            event,
            message -> {
                // 设置延时时间(毫秒)
                message.getMessageProperties().setHeader("x-delay", 
                    DELAY_MINUTES * 60 * 1000);
                return message;
            }
        );
    }
}
```

### 3.3 延时消息消费和短信发送

```java
@Component
@RequiredArgsConstructor
@Slf4j
public class OfflineReminderConsumer {
    
    private final RedisTemplate<String, String> redisTemplate;
    private final SmsService smsService;
    private final UserService userService;
    
    private static final String KEY_COUNT = "offline_msg:count:";
    private static final String KEY_SMS_SENT = "offline_msg:sms_sent:";
    private static final String KEY_PENDING = "offline_msg:pending:";
    
    /**
     * 消费延时消息,发送短信提醒
     */
    @RabbitListener(queues = OfflineMessageQueueConfig.QUEUE_DELAY)
    public void handleDelayedReminder(OfflineReminderEvent event) {
        Long userId = event.getUserId();
        log.info("处理用户{}的延时提醒任务", userId);
        
        try {
            // 检查未读消息数量
            String countKey = KEY_COUNT + userId;
            String countStr = redisTemplate.opsForValue().get(countKey);
            
            if (StringUtils.isEmpty(countStr)) {
                log.info("用户{}未读消息已清空,取消提醒", userId);
                return;
            }
            
            int unreadCount = Integer.parseInt(countStr);
            if (unreadCount <= 0) {
                log.info("用户{}未读消息数为0,取消提醒", userId);
                return;
            }
            
            // 防重复发送检查
            String smsSentKey = KEY_SMS_SENT + userId;
            Boolean alreadySent = redisTemplate.hasKey(smsSentKey);
            if (Boolean.TRUE.equals(alreadySent)) {
                log.warn("用户{}短信已发送过,跳过", userId);
                return;
            }
            
            // 发送短信
            sendSmsReminder(userId, unreadCount);
            
            // 清理Redis标识
            cleanupRedisKeys(userId);
            
        } catch (Exception e) {
            log.error("处理用户{}的延时提醒失败", userId, e);
        }
    }
    
    /**
     * 发送短信提醒
     */
    private void sendSmsReminder(Long userId, int unreadCount) {
        // 获取用户手机号
        User user = userService.getById(userId);
        if (user == null || StringUtils.isEmpty(user.getPhone())) {
            log.warn("用户{}手机号为空,无法发送短信", userId);
            return;
        }
        
        // 构造短信内容
        String content = String.format("您有%d条未读消息,请及时查看。", unreadCount);
        
        // 调用短信服务
        boolean success = smsService.sendSms(user.getPhone(), content);
        
        if (success) {
            log.info("用户{}短信发送成功,未读消息数:{}", userId, unreadCount);
            
            // 标记已发送(防重复)
            String smsSentKey = KEY_SMS_SENT + userId;
            redisTemplate.opsForValue().set(smsSentKey, "1", 1, TimeUnit.HOURS);
        } else {
            log.error("用户{}短信发送失败", userId);
        }
    }
    
    /**
     * 清理Redis标识
     */
    private void cleanupRedisKeys(Long userId) {
        redisTemplate.delete(KEY_PENDING + userId);
        redisTemplate.delete(KEY_COUNT + userId);
    }
}
```

### 3.4 用户上线清理

```java
/**
 * 用户上线时清理离线消息标识
 */
@Override
public void onUserOnline(Long userId) {
    String pendingKey = KEY_PENDING + userId;
    String countKey = KEY_COUNT + userId;
    
    // 检查是否有待处理的离线消息
    Boolean hasPending = redisTemplate.hasKey(pendingKey);
    
    if (Boolean.TRUE.equals(hasPending)) {
        log.info("用户{}上线,清理离线消息标识", userId);
        
        // 删除pending和count标识
        redisTemplate.delete(pendingKey);
        redisTemplate.delete(countKey);
        
        // 注意:延时消息仍会触发,但在消费时会因为count不存在而跳过
    }
}
```

---

## 四、延时队列实现方案对比

### 4.1 方案对比

| 方案 | 原理 | 优点 | 缺点 | 适用场景 |
|------|------|------|------|---------|
| **RabbitMQ延时插件** | x-delayed-message | 简单易用,精确延时 | 需要安装插件 | 中小规模 |
| **RabbitMQ死信队列** | TTL+死信交换机 | 无需插件 | 配置复杂,延时不灵活 | 固定延时 |
| **Redis过期回调** | Key过期通知 | 简单,无需MQ | 不可靠,可能丢失 | 非关键业务 |
| **时间轮算法** | HashedWheelTimer | 高性能,内存消耗小 | 单机,不持久化 | 单机应用 |
| **定时任务扫描** | 定期扫描DB | 简单可靠 | 延时不精确,DB压力大 | 简单场景 |

### 4.2 推荐方案

**本项目采用: RabbitMQ延时插件**

**安装延时插件**:
```bash
# 下载插件
cd /usr/local/rabbitmq/plugins
wget https://github.com/rabbitmq/rabbitmq-delayed-message-exchange/releases/download/v3.12.0/rabbitmq_delayed_message_exchange-3.12.0.ez

# 启用插件
rabbitmq-plugins enable rabbitmq_delayed_message_exchange

# 重启RabbitMQ
systemctl restart rabbitmq-server

# 验证插件
rabbitmq-plugins list | grep delayed
```

---

## 五、性能优化

### 5.1 Redis优化

**1. 使用Lua脚本保证原子性**

```lua
-- 原子性处理离线消息
local userId = KEYS[1]
local pendingKey = "offline_msg:pending:" .. userId
local countKey = "offline_msg:count:" .. userId

-- 检查是否存在pending标识
local hasPending = redis.call('EXISTS', pendingKey)

if hasPending == 0 then
    -- 首次离线消息
    redis.call('SETEX', pendingKey, 600, '1')
    redis.call('SETEX', countKey, 600, '1')
    return 0  -- 需要创建延时任务
else
    -- 已有延时任务,递增计数
    redis.call('INCR', countKey)
    return 1  -- 无需创建延时任务
end
```

**2. Pipeline批量操作**

```java
/**
 * 批量检查用户离线消息状态
 */
public Map<Long, Integer> batchCheckOfflineMessage(List<Long> userIds) {
    List<Object> results = redisTemplate.executePipelined(
        (RedisCallback<Object>) connection -> {
            for (Long userId : userIds) {
                String countKey = (KEY_COUNT + userId).getBytes();
                connection.get(countKey);
            }
            return null;
        }
    );
    
    Map<Long, Integer> resultMap = new HashMap<>();
    for (int i = 0; i < userIds.size(); i++) {
        Object result = results.get(i);
        if (result != null) {
            resultMap.put(userIds.get(i), Integer.parseInt(result.toString()));
        }
    }
    return resultMap;
}
```

### 5.2 RabbitMQ优化

**1. 消息持久化**

```java
rabbitTemplate.convertAndSend(
    EXCHANGE_DELAY,
    ROUTING_KEY_DELAY,
    event,
    message -> {
        // 设置延时
        message.getMessageProperties().setHeader("x-delay", delayMs);
        
        // 消息持久化
        message.getMessageProperties().setDeliveryMode(MessageDeliveryMode.PERSISTENT);
        
        return message;
    }
);
```

**2. 消费者确认机制**

```yaml
spring:
  rabbitmq:
    listener:
      simple:
        acknowledge-mode: manual  # 手动确认
        prefetch: 10  # 预取数量
```

```java
@RabbitListener(queues = QUEUE_DELAY)
public void handleDelayedReminder(
    OfflineReminderEvent event,
    Channel channel,
    @Header(AmqpHeaders.DELIVERY_TAG) long deliveryTag
) {
    try {
        // 处理消息
        processReminder(event);
        
        // 手动确认
        channel.basicAck(deliveryTag, false);
        
    } catch (Exception e) {
        log.error("处理延时提醒失败", e);
        
        // 拒绝消息并重新入队
        channel.basicNack(deliveryTag, false, true);
    }
}
```

### 5.3 短信限流

```java
@Component
@RequiredArgsConstructor
public class SmsRateLimiter {
    
    private final RedisTemplate<String, String> redisTemplate;
    
    /**
     * 检查是否允许发送短信
     * 规则:同一用户1小时内最多发送3条
     */
    public boolean allowSend(Long userId) {
        String key = "sms:limit:" + userId;
        String countStr = redisTemplate.opsForValue().get(key);
        
        int count = countStr == null ? 0 : Integer.parseInt(countStr);
        
        if (count >= 3) {
            log.warn("用户{}短信发送超过限制", userId);
            return false;
        }
        
        // 递增计数
        if (countStr == null) {
            redisTemplate.opsForValue().set(key, "1", 1, TimeUnit.HOURS);
        } else {
            redisTemplate.opsForValue().increment(key);
        }
        
        return true;
    }
}
```

---

## 六、监控和告警

### 6.1 核心监控指标

| 指标类别 | 指标名称 | 说明 | 阈值 |
|---------|---------|------|------|
| 业务指标 | 延时任务创建数 | 每分钟创建的延时任务数 | - |
| 业务指标 | 短信发送数 | 每小时短信发送数量 | <1000 |
| 业务指标 | 短信发送成功率 | 短信发送成功比例 | >99% |
| 性能指标 | 消息处理延迟 | 消息从入队到消费的时间 | <100ms |
| 成本指标 | 短信成本节约率 | 对比直接发送的成本节约 | >90% |

### 6.2 告警规则

```java
@Component
@RequiredArgsConstructor
public class OfflineMessageMonitor {
    
    private final MeterRegistry meterRegistry;
    
    /**
     * 记录延时任务创建
     */
    public void recordDelayTask(Long userId) {
        meterRegistry.counter("offline.message.delay.task.created",
            "userId", userId.toString()).increment();
    }
    
    /**
     * 记录短信发送
     */
    public void recordSmsSent(boolean success, int messageCount) {
        meterRegistry.counter("offline.message.sms.sent",
            "status", success ? "success" : "failure",
            "count", String.valueOf(messageCount)).increment();
    }
    
    /**
     * 记录成本节约
     */
    public void recordCostSaving(int originalCount, int actualCount) {
        double savingRate = (double) (originalCount - actualCount) / originalCount * 100;
        meterRegistry.gauge("offline.message.cost.saving.rate", savingRate);
    }
}
```

---

## 七、经验总结

### 7.1 核心优势

1. **成本大幅降低**
   - 短信数量从N条降为1条
   - 成本节约率>90%
   - 某客户每月节约短信费用3000+元

2. **用户体验提升**
   - 避免短信轰炸
   - 用户投诉率下降80%
   - 消息查看率提升40%

3. **系统可靠性高**
   - RabbitMQ消息持久化
   - 多重防重复发送机制
   - 失败重试保障

### 7.2 注意事项

1. **延时时间设置**
   - 5分钟是经验值,可根据业务调整
   - 太短:合并效果不明显
   - 太长:用户感知延迟

2. **消息清理时机**
   - 用户上线时清理计数器
   - 避免延时消息仍然触发
   - 在消费端做双重检查

3. **短信限流**
   - 防止恶意刷短信
   - 同一用户1小时最多3条
   - 全局QPS限制

4. **监控告警**
   - 监控短信发送失败率
   - 监控延时消息堆积
   - 监控成本节约效果

### 7.3 扩展思路

1. **智能延时**
   - 根据用户行为模式动态调整延时时间
   - 活跃用户缩短延时(3分钟)
   - 不活跃用户延长延时(10分钟)

2. **多渠道提醒**
   - 短信、邮件、App推送
   - 根据用户偏好选择渠道
   - 按优先级依次降级

3. **内容个性化**
   - 发送者信息:"张三发来15条消息"
   - 消息摘要:"关于订单#12345的讨论"
   - 提升用户点击率

---

> 作者:袁剑
> GitHub: https://github.com/gOODiDEA2002/lark-parent
> 博客:https://www.cnblogs.com/goodidea
> 
> 本文基于实际项目经验总结,代码已脱敏处理。
> 如有问题欢迎交流讨论!

