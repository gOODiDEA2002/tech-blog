# 基于Netty的高性能WebSocket服务器实现

> 本文分享我在2024-2025年开发实时通讯系统时，如何基于Netty实现高性能WebSocket服务器的实践经验，重点介绍连接管理、消息分发和集群化部署。

## 一、项目背景

### 1.1 业务需求

2024年下半年，我在开发一个电商SaaS平台时，需要实现实时通讯功能，包括客服聊天、订单通知、系统消息推送等场景。核心需求包括：

- 支持10000+并发连接
- 消息实时推送（延迟<200ms）
- 支持私聊、群聊、系统通知
- 多端同步（Web、App、小程序）
- 支持心跳检测和断线重连
- 集群化部署（水平扩展）

### 1.2 技术选型

**为什么选择Netty而不是Spring WebSocket?**

对比了几种方案后，我最终选择了Netty：

| 对比项 | Netty | Spring WebSocket | Socket.IO |
|--------|-------|------------------|-----------|
| 性能 | 极高（零拷贝、直接内存） | 中等 | 较低（协议复杂） |
| 并发能力 | 10000+ | 5000左右 | 3000左右 |
| 协议支持 | TCP、UDP、WebSocket等 | WebSocket | WebSocket、轮询 |
| 灵活性 | 高（完全可控） | 中（受Spring限制） | 低（封装过度） |
| 学习成本 | 高 | 低 | 低 |
| 社区支持 | 非常活跃 | Spring生态 | 活跃 |

**选择Netty的理由**：

1. 性能强：Netty底层采用Reactor模型 + 零拷贝技术，性能是Spring WebSocket的2-3倍
2. 并发高：轻松支持10000+并发连接，单机处理能力强
3. 灵活：可以完全控制协议细节、编解码、业务逻辑
4. 成熟：Dubbo、RocketMQ、Elasticsearch等知名项目都在用
5. 可控：出问题时容易排查，不会被框架黑盒限制

### 1.3 系统架构

整体架构分为三层：

```
客户端（Web/App/小程序）
    ↓ WebSocket长连接
IM Server集群（Netty + Spring Boot）
    ↓ Redis MQ
Platform API（业务处理）
```

**关键设计**：
- IM Server只负责连接管理和消息推送（无业务逻辑）
- Platform API处理业务逻辑（登录校验、消息存储等）
- Redis作为消息队列实现集群间通信

---

## 二、核心实现

### 2.1 WebSocket服务器搭建

#### (1) 服务器启动

Netty服务器的核心是配置Bootstrap和ChannelPipeline。我这边的实现代码如下：

```java
@Slf4j
@Component
public class WebSocketServer {
    
    @Value("${websocket.port}")
    private int port;
    
    private EventLoopGroup bossGroup;
    private EventLoopGroup workGroup;
    
    public void start() {
        ServerBootstrap bootstrap = new ServerBootstrap();
        // 创建两个线程池：boss负责接收连接，worker负责处理业务
        bossGroup = new NioEventLoopGroup();  // 默认线程数 = CPU核心数 * 2
        workGroup = new NioEventLoopGroup();
        
        bootstrap.group(bossGroup, workGroup)
                .channel(NioServerSocketChannel.class)  // 使用NIO模式
                .childHandler(new ChannelInitializer<Channel>() {
                    @Override
                    protected void initChannel(Channel ch) {
                        ChannelPipeline pipeline = ch.pipeline();
                        
                        // 1. 心跳检测：60秒没有读事件就触发IdleStateEvent
                        pipeline.addLast(new IdleStateHandler(60, 0, 0, TimeUnit.SECONDS));
                        
                        // 2. HTTP编解码
                        pipeline.addLast("http-codec", new HttpServerCodec());
                        
                        // 3. IP检测（可选，用于获取真实IP）
                        pipeline.addLast("ipDetect", new IPDetectHandler());
                        
                        // 4. HTTP聚合器：将多个HTTP消息聚合成一个FullHttpRequest
                        pipeline.addLast("aggregator", new HttpObjectAggregator(65535));
                        
                        // 5. 分块写处理器：支持大文件传输
                        pipeline.addLast("http-chunked", new ChunkedWriteHandler());
                        
                        // 6. WebSocket协议处理器：升级HTTP到WebSocket
                        pipeline.addLast(new WebSocketServerProtocolHandler("/im"));
                        
                        // 7. 自定义消息编解码
                        pipeline.addLast("encode", new MessageProtocolEncoder());
                        pipeline.addLast("decode", new MessageProtocolDecoder());
                        
                        // 8. 业务处理器
                        pipeline.addLast("handler", new IMChannelHandler());
                    }
                })
                .option(ChannelOption.SO_BACKLOG, 128)  // 连接队列大小
                .childOption(ChannelOption.SO_KEEPALIVE, true);  // 开启TCP keepalive
        
        try {
            bootstrap.bind(port).sync().channel();
            log.info("WebSocket服务器启动成功，端口：{}", port);
        } catch (InterruptedException e) {
            log.error("WebSocket服务器启动失败", e);
        }
    }
    
    public void stop() {
        if (bossGroup != null) {
            bossGroup.shutdownGracefully();
        }
        if (workGroup != null) {
            workGroup.shutdownGracefully();
        }
        log.info("WebSocket服务器已停止");
    }
}
```

**关键点说明**：

1. **主从Reactor模型**：`bossGroup`负责接收连接，`workGroup`负责处理I/O和业务
2. **ChannelPipeline**：Handler按顺序执行，像一条流水线
3. **IdleStateHandler**：实现心跳检测，60秒无读事件就断开连接
4. **WebSocketServerProtocolHandler**：自动处理WebSocket握手、Ping/Pong等

#### (2) 为什么性能高？

Netty的高性能来自几个关键设计：

**零拷贝**：
```java
// 传统IO需要4次数据拷贝：
磁盘 -> 内核缓冲区 -> 用户缓冲区 -> Socket缓冲区 -> 网卡

// Netty使用DirectBuffer，减少拷贝次数：
磁盘 -> 内核缓冲区 -> Socket缓冲区 -> 网卡
```

**Reactor模型**：
- Boss线程专门接收连接（accept）
- Worker线程处理读写和业务
- 每个线程管理多个连接，避免线程切换开销

**内存池**：
- Netty使用PooledByteBufAllocator重用ByteBuf
- 减少GC压力，提升性能

### 2.2 消息处理

#### (1) 核心Handler实现

```java
@Slf4j
public class IMChannelHandler extends SimpleChannelInboundHandler<IMSendInfo> {
    
    /**
     * 接收到消息后的处理
     */
    @Override
    protected void channelRead0(ChannelHandlerContext ctx, IMSendInfo sendInfo) {
        log.info("收到消息 - Channel:{}, 命令:{}, 内容:{}", 
            ctx.channel().id().asLongText(),
            sendInfo.getCmd(),
            sendInfo.getData());
        
        // 根据消息类型创建对应的处理器
        AbstractMessageProcessor processor = ProcessorFactory.createProcessor(
            IMCmdType.fromCode(sendInfo.getCmd())
        );
        
        // 处理消息
        processor.process(ctx, processor.transForm(sendInfo.getData()));
    }
    
    /**
     * 异常处理
     */
    @Override
    public void exceptionCaught(ChannelHandlerContext ctx, Throwable cause) {
        log.error("Channel异常 - Channel:{}, 异常信息:{}", 
            ctx.channel().id().asLongText(), 
            cause.getMessage(),
            cause);
        // 不要在这里直接关闭连接，可能只是临时异常
    }
    
    /**
     * 连接建立
     */
    @Override
    public void handlerAdded(ChannelHandlerContext ctx) {
        log.info("新连接建立 - Channel:{}, 远程地址:{}", 
            ctx.channel().id().asLongText(),
            ctx.channel().remoteAddress());
    }
    
    /**
     * 用户事件触发（心跳检测）
     */
    @Override
    public void userEventTriggered(ChannelHandlerContext ctx, Object evt) throws Exception {
        if (evt instanceof WebSocketServerProtocolHandler.HandshakeComplete) {
            // WebSocket握手成功
            log.info("WebSocket连接建立 - Channel:{}", 
                ctx.channel().id().asLongText());
        } else if (evt instanceof IdleStateEvent) {
            IdleState state = ((IdleStateEvent) evt).state();
            if (state == IdleState.READER_IDLE) {
                // 60秒没有读事件，说明客户端没有发心跳，主动断开
                Long userId = ctx.channel().attr(AttributeKey.valueOf("USER_ID")).get();
                log.info("心跳超时，主动断开连接 - Channel:{}, 用户ID:{}", 
                    ctx.channel().id().asLongText(),
                    userId);
                ctx.channel().close();
            }
        } else {
            super.userEventTriggered(ctx, evt);
        }
    }
    
    /**
     * 连接断开
     */
    @Override
    public void handlerRemoved(ChannelHandlerContext ctx) {
        Long userId = ctx.channel().attr(AttributeKey.valueOf("USER_ID")).get();
        Integer terminal = ctx.channel().attr(AttributeKey.valueOf("TERMINAL_TYPE")).get();
        
        log.info("连接断开 - Channel:{}, 用户ID:{}, 终端:{}", 
            ctx.channel().id().asLongText(),
            userId,
            terminal);
        
        // 从连接管理器中移除
        UserChannelCtxMap.removeChannelCtx(userId, terminal);
        
        // 从Redis中移除用户在线状态
        String key = "im:user:server:" + userId + ":" + terminal;
        redisTemplate.delete(key);
    }
}
```

**关键设计**：
- **策略模式**：根据消息类型(登录、心跳、私聊、群聊)选择不同的Processor处理
- **心跳检测**：通过IdleStateHandler + userEventTriggered实现
- **连接管理**：建立和断开时维护用户-Channel映射

#### (2) 处理器工厂

```java
public class ProcessorFactory {
    
    public static AbstractMessageProcessor createProcessor(IMCmdType cmd) {
        return switch (cmd) {
            case LOGIN -> SpringContextHolder.getBean(LoginProcessor.class);
            case HEART_BEAT -> SpringContextHolder.getBean(HeartbeatProcessor.class);
            case PRIVATE_MESSAGE -> SpringContextHolder.getBean(PrivateMessageProcessor.class);
            case GROUP_MESSAGE -> SpringContextHolder.getBean(GroupMessageProcessor.class);
            case SYSTEM_MESSAGE -> SpringContextHolder.getBean(SystemMessageProcessor.class);
            default -> null;
        };
    }
}
```

**为什么用工厂模式？**
- 解耦：新增消息类型只需增加Processor，不需要修改Handler
- 可维护：每种消息类型的处理逻辑独立
- 可测试：可以单独测试每个Processor

### 2.3 连接管理

#### (1) 用户登录处理

```java
@Slf4j
@Component
public class LoginProcessor extends AbstractMessageProcessor<IMLoginInfo> {
    
    @Override
    public void process(ChannelHandlerContext ctx, IMLoginInfo loginInfo) {
        // 1. 校验Token
        if (!JwtUtil.checkSign(loginInfo.getAccessToken(), accessTokenSecret)) {
            ctx.channel().close();
            log.warn("Token校验失败，强制下线");
            return;
        }
        
        // 2. 解析用户信息
        AuthUser authUser = TokenUtil.getAuthUser(loginInfo.getAccessToken());
        Long userId = Long.parseLong(authUser.getId());
        Integer terminal = loginInfo.getTerminal();
        
        log.info("用户登录 - 用户ID:{}, 终端:{}", userId, terminal);
        
        // 3. 检查异地登录
        ChannelHandlerContext oldCtx = UserChannelCtxMap.getChannelCtx(userId, terminal);
        if (oldCtx != null && !ctx.channel().id().equals(oldCtx.channel().id())) {
            // 强制旧连接下线
            IMSendInfo<Object> sendInfo = new IMSendInfo<>();
            sendInfo.setCmd(IMCmdType.FORCE_LOGOUT.code());
            sendInfo.setData("您已在其他地方登录，将被强制下线");
            oldCtx.channel().writeAndFlush(sendInfo);
            log.info("异地登录，强制下线旧连接");
        }
        
        // 4. 绑定用户和Channel
        UserChannelCtxMap.addChannelCtx(userId, terminal, ctx);
        
        // 5. 设置Channel属性
        ctx.channel().attr(AttributeKey.valueOf("USER_ID")).set(userId);
        ctx.channel().attr(AttributeKey.valueOf("TERMINAL_TYPE")).set(terminal);
        ctx.channel().attr(AttributeKey.valueOf("HEARTBEAT_TIMES")).set(0L);
        
        // 6. 在Redis中记录用户在线状态
        String key = "im:user:server:" + userId + ":" + terminal;
        redisTemplate.opsForValue().set(
            key, 
            IMServerGroup.serverId,  // 当前服务器ID
            60,  // 60秒过期（心跳会续期）
            TimeUnit.SECONDS
        );
        
        // 7. 响应客户端
        IMSendInfo<Object> response = new IMSendInfo<>();
        response.setCmd(IMCmdType.LOGIN.code());
        ctx.channel().writeAndFlush(response);
    }
}
```

**关键点**：
1. Token校验：防止非法连接
2. 异地登录检测：同一账号同一终端只能有一个连接
3. Channel属性：通过AttributeKey存储用户信息
4. Redis在线状态：记录用户连接到哪个服务器（用于集群）

#### (2) 连接管理器

```java
public class UserChannelCtxMap {
    
    // 存储用户-Channel映射
    // Key: userId_terminal, Value: ChannelHandlerContext
    private static final Map<String, ChannelHandlerContext> channelMap = new ConcurrentHashMap<>();
    
    /**
     * 添加连接
     */
    public static void addChannelCtx(Long userId, Integer terminal, ChannelHandlerContext ctx) {
        String key = userId + "_" + terminal;
        channelMap.put(key, ctx);
    }
    
    /**
     * 获取连接
     */
    public static ChannelHandlerContext getChannelCtx(Long userId, Integer terminal) {
        String key = userId + "_" + terminal;
        return channelMap.get(key);
    }
    
    /**
     * 移除连接
     */
    public static void removeChannelCtx(Long userId, Integer terminal) {
        String key = userId + "_" + terminal;
        channelMap.remove(key);
    }
    
    /**
     * 获取所有在线用户数
     */
    public static int getOnlineUserCount() {
        return channelMap.size();
    }
}
```

**为什么用ConcurrentHashMap？**
- 线程安全：Netty的EventLoop是单线程，但多个EventLoop会并发访问Map
- 性能好：相比Hashtable和synchronizedMap，ConcurrentHashMap性能更好
- 分段锁：只锁定部分数据，并发度高

### 2.4 消息推送

#### (1) 私聊消息处理

```java
@Slf4j
@Component
public class PrivateMessageProcessor extends AbstractMessageProcessor<IMRecvInfo> {
    
    @Override
    public void process(IMRecvInfo recvInfo) {
        IMUserInfo sender = recvInfo.getSender();
        IMUserInfo receiver = recvInfo.getReceivers().get(0);
        
        log.info("接收到私聊消息 - 发送者:{}, 接收者:{}, 内容:{}", 
            sender.getId(), receiver.getId(), recvInfo.getData());
        
        try {
            // 1. 查找接收者的Channel
            ChannelHandlerContext ctx = UserChannelCtxMap.getChannelCtx(
                receiver.getId(), 
                receiver.getTerminal()
            );
            
            if (ctx != null) {
                // 2. 直接推送消息
                IMSendInfo<Object> sendInfo = new IMSendInfo<>();
                sendInfo.setCmd(IMCmdType.PRIVATE_MESSAGE.code());
                sendInfo.setData(recvInfo.getData());
                ctx.channel().writeAndFlush(sendInfo);
                
                // 3. 发送成功确认
                sendResult(recvInfo, IMSendCode.SUCCESS);
            } else {
                // 4. 用户不在线或不在本服务器
                sendResult(recvInfo, IMSendCode.NOT_FIND_CHANNEL);
                log.error("未找到接收者Channel");
            }
        } catch (Exception e) {
            sendResult(recvInfo, IMSendCode.UNKNOWN_ERROR);
            log.error("发送异常", e);
        }
    }
    
    private void sendResult(IMRecvInfo recvInfo, IMSendCode sendCode) {
        if (recvInfo.getSendResult()) {
            IMSendResult<Object> result = new IMSendResult<>();
            result.setSender(recvInfo.getSender());
            result.setReceiver(recvInfo.getReceivers().get(0));
            result.setCode(sendCode.code());
            result.setData(recvInfo.getData());
            
            // 推送到结果队列（Platform API会消费）
            String key = "im:result:private:" + recvInfo.getServiceName();
            redisTemplate.opsForList().rightPush(key, result);
        }
    }
}
```

**消息推送流程**：
```
Platform API -> Redis MQ -> IM Server -> WebSocket -> 客户端
```

---

## 三、集群化方案

### 3.1 为什么需要集群？

单机IM Server的问题：
- 单点故障：服务器挂了，所有用户掉线
- 性能瓶颈：单机最多支持10000连接（受限于CPU、内存、网络）
- 无法水平扩展：用户增长时无法增加服务器

### 3.2 集群架构

```mermaid
graph TB
    subgraph 客户端
        Web[Web客户端]
        App[App客户端]
        Mini[小程序客户端]
    end
    
    subgraph IM Server集群
        Server1[IM Server 1]
        Server2[IM Server 2]
        Server3[IM Server 3]
    end
    
    subgraph Redis消息队列
        Queue1[队列: im:unread:server1]
        Queue2[队列: im:unread:server2]
        Queue3[队列: im:unread:server3]
        Online[在线状态: im:user:server:userId]
    end
    
    subgraph Platform API
        API[Platform API]
    end
    
    Web -.WebSocket.-> Server1
    App -.WebSocket.-> Server2
    Mini -.WebSocket.-> Server3
    
    Server1 --> Queue1
    Server2 --> Queue2
    Server3 --> Queue3
    
    Server1 --> Online
    Server2 --> Online
    Server3 --> Online
    
    API --> Queue1
    API --> Queue2
    API --> Queue3
    API --> Online
    
    style Server1 fill:#ffcccc
    style Server2 fill:#ccffcc
    style Server3 fill:#ccccff
```

### 3.3 关键实现

#### (1) 服务器ID分配

```java
@Component
public class IMServerGroup {
    
    // 当前服务器ID（唯一标识）
    public static Long serverId;
    
    @PostConstruct
    public void init() {
        // 从配置文件读取，或者用雪花算法生成
        serverId = snowflakeIdWorker.nextId();
        log.info("IM Server启动，ID:{}", serverId);
    }
}
```

#### (2) 消息路由

```java
@Service
public class MessageRouteService {
    
    /**
     * 推送私聊消息
     */
    public void sendPrivateMessage(PrivateMessageRequest request) {
        Long receiverId = request.getReceiverId();
        Integer terminal = request.getTerminal();
        
        // 1. 查询接收者连接的服务器ID
        String key = "im:user:server:" + receiverId + ":" + terminal;
        String serverId = redisTemplate.opsForValue().get(key);
        
        if (serverId == null) {
            // 用户不在线
            saveOfflineMessage(request);
            return;
        }
        
        // 2. 构建消息
        IMRecvInfo recvInfo = new IMRecvInfo();
        recvInfo.setCmd(IMCmdType.PRIVATE_MESSAGE.code());
        recvInfo.setSender(request.getSender());
        recvInfo.setReceivers(List.of(request.getReceiver()));
        recvInfo.setData(request.getData());
        
        // 3. 推送到对应服务器的队列
        String queueKey = "im:unread:" + serverId;
        redisTemplate.opsForList().rightPush(queueKey, recvInfo);
        
        log.info("消息已推送到队列 - serverId:{}, 接收者:{}", serverId, receiverId);
    }
}
```

#### (3) 消息消费

每个IM Server启动后，会启动一个后台任务持续消费自己的队列：

```java
@Component
public class PullPrivateMessageTask extends AbstractPullMessageTask {
    
    @Scheduled(fixedRate = 100)  // 每100ms拉取一次
    public void pullMessage() {
        // 构建队列key
        String queueKey = "im:unread:" + IMServerGroup.serverId;
        
        // 从队列左侧弹出消息（LPOP）
        IMRecvInfo recvInfo = redisTemplate.opsForList().leftPop(queueKey);
        
        if (recvInfo != null) {
            // 处理消息
            PrivateMessageProcessor processor = SpringContextHolder.getBean(
                PrivateMessageProcessor.class
            );
            processor.process(recvInfo);
        }
    }
}
```

**为什么用Redis List？**
- 简单：List天然支持队列语义（LPOP/RPUSH）
- 高性能：Redis单机QPS可达10万+
- 可靠：可以通过BRPOPLPUSH实现可靠消息队列
- 成本低：不需要引入RabbitMQ、Kafka等重量级组件

### 3.4 集群优势

| 项目 | 单机 | 集群（3台） |
|------|------|------------|
| 最大连接数 | 10,000 | 30,000 |
| 可用性 | 99% | 99.9% |
| 故障恢复 | 手动重启 | 自动切换 |
| 扩展性 | 垂直扩展（升级配置） | 水平扩展（加机器） |

---

## 四、性能优化

### 4.1 连接优化

#### (1) 心跳间隔调优

心跳间隔太短：
- 浪费带宽
- 增加服务器压力

心跳间隔太长：
- 无法及时检测断线
- 连接堆积

**我的配置**：
- 客户端每30秒发一次心跳
- 服务端60秒没收到心跳就断开连接

```java
// 客户端
setInterval(() => {
  ws.send(JSON.stringify({
    cmd: 2,  // 心跳命令
    data: {}
  }));
}, 30000);

// 服务端
pipeline.addLast(new IdleStateHandler(60, 0, 0, TimeUnit.SECONDS));
```

#### (2) 连接复用

WebSocket是长连接，建立连接的开销较大（三次握手 + TLS握手 + WebSocket握手）。

**优化方案**：
- 客户端保持连接，不要频繁断开重连
- 服务端不要轻易关闭连接，除非确认客户端已离线

### 4.2 内存优化

#### (1) ByteBuf池化

Netty默认会池化ByteBuf，但要注意**手动释放**：

```java
@Override
protected void channelRead0(ChannelHandlerContext ctx, IMSendInfo msg) {
    try {
        // 处理消息
        processor.process(ctx, msg);
    } finally {
        // Netty会自动释放，不需要手动调用
        // ReferenceCountUtil.release(msg);
    }
}
```

**避坑提示**：
- SimpleChannelInboundHandler会自动释放消息，不需要手动release
- 如果用ChannelInboundHandlerAdapter，需要手动release

#### (2) 限制连接数

单机连接数过多会导致OOM：

```java
@Component
public class ConnectionLimitHandler extends ChannelInboundHandlerAdapter {
    
    private static final int MAX_CONNECTIONS = 10000;
    private static final AtomicInteger connectionCount = new AtomicInteger(0);
    
    @Override
    public void channelActive(ChannelHandlerContext ctx) throws Exception {
        if (connectionCount.incrementAndGet() > MAX_CONNECTIONS) {
            log.warn("连接数已达上限，拒绝新连接");
            ctx.channel().close();
            connectionCount.decrementAndGet();
            return;
        }
        super.channelActive(ctx);
    }
    
    @Override
    public void channelInactive(ChannelHandlerContext ctx) throws Exception {
        connectionCount.decrementAndGet();
        super.channelInactive(ctx);
    }
}
```

### 4.3 消息优化

#### (1) 消息压缩

对于大消息（>1KB），可以压缩后传输：

```java
public class MessageCompressor {
    
    public static byte[] compress(String data) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (GZIPOutputStream gzip = new GZIPOutputStream(baos)) {
            gzip.write(data.getBytes(StandardCharsets.UTF_8));
        }
        return baos.toByteArray();
    }
    
    public static String decompress(byte[] data) throws IOException {
        ByteArrayInputStream bais = new ByteArrayInputStream(data);
        try (GZIPInputStream gzip = new GZIPInputStream(bais)) {
            return new String(gzip.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
```

#### (2) 批量推送

对于群聊消息，不要循环推送，而是批量写出：

```java
// 不推荐：循环writeAndFlush
for (ChannelHandlerContext ctx : channels) {
    ctx.channel().writeAndFlush(msg);  // 每次都会flush，性能差
}

// 推荐：批量write + 最后flush
for (ChannelHandlerContext ctx : channels) {
    ctx.channel().write(msg);  // 只写入，不flush
}
// 最后统一flush
channels.get(0).channel().flush();
```

**性能提升**：
- 循环writeAndFlush：1000次系统调用
- 批量write + flush：1次系统调用

---

## 五、运维监控

### 5.1 关键指标

我通过Prometheus监控以下指标：

| 指标 | 说明 | 告警阈值 |
|------|------|---------|
| 在线连接数 | 当前WebSocket连接数 | >8000（单机） |
| 消息延迟 | 消息推送的平均延迟 | >500ms |
| 队列积压 | Redis队列中未处理的消息数 | >1000 |
| 心跳超时率 | 因心跳超时断开的连接比例 | >10% |
| 异常断开率 | 非正常断开的连接比例 | >5% |

### 5.2 监控实现

```java
@Component
public class IMMetrics {
    
    // Prometheus指标
    private final Gauge onlineConnections = Gauge.build()
            .name("im_online_connections")
            .help("当前在线连接数")
            .register();
    
    private final Histogram messageLatency = Histogram.build()
            .name("im_message_latency_seconds")
            .help("消息推送延迟")
            .register();
    
    @Scheduled(fixedRate = 5000)
    public void updateMetrics() {
        // 更新在线连接数
        onlineConnections.set(UserChannelCtxMap.getOnlineUserCount());
    }
    
    public void recordMessageLatency(long startTime) {
        double latency = (System.currentTimeMillis() - startTime) / 1000.0;
        messageLatency.observe(latency);
    }
}
```

### 5.3 常见问题排查

#### 问题1: 连接突然断开

**现象**：用户反馈频繁掉线

**排查步骤**：
1. 查看日志：是心跳超时还是异常断开？
2. 检查网络：是否有丢包、延迟过高？
3. 检查负载：服务器CPU、内存是否正常？

**解决方案**：
- 心跳超时：调整心跳间隔，或检查客户端网络
- 异常断开：查看exception日志，修复bug
- 负载过高：增加服务器或优化代码

#### 问题2: 消息推送失败

**现象**：Platform API发送消息，但用户收不到

**排查步骤**：
1. 检查Redis队列：消息是否成功推送到队列？
2. 检查用户在线状态：用户是否真的在线？
3. 检查IM Server日志：是否有异常日志？

**解决方案**：
- 队列问题：检查Redis连接、权限
- 用户不在线：改为离线消息存储
- IM Server异常：修复bug并重新部署

#### 问题3: 内存泄漏

**现象**：IM Server运行一段时间后OOM

**排查步骤**：
1. Dump堆内存：jmap -dump:format=b,file=heap.hprof <pid>
2. 分析堆：MAT或JProfiler查看哪些对象占用内存
3. 检查代码：是否有ByteBuf未释放、Map未清理等

**解决方案**：
- ByteBuf泄漏：确保使用SimpleChannelInboundHandler或手动release
- Map泄漏：定期清理UserChannelCtxMap中的无效连接
- 其他泄漏：根据堆分析结果修复

---

## 六、踩过的坑

### 6.1 心跳超时误判

**问题**：有些用户网络较差，偶尔心跳超时就被断开

**解决**：改为"连续3次心跳超时"才断开

```java
@Override
public void userEventTriggered(ChannelHandlerContext ctx, Object evt) {
    if (evt instanceof IdleStateEvent) {
        Long times = ctx.channel().attr(AttributeKey.valueOf("HEARTBEAT_TIMES")).get();
        times = times == null ? 0 : times;
        
        if (times >= 2) {  // 连续3次超时（0, 1, 2）
            log.info("连续3次心跳超时，断开连接");
            ctx.channel().close();
        } else {
            ctx.channel().attr(AttributeKey.valueOf("HEARTBEAT_TIMES")).set(times + 1);
        }
    }
}

// 收到心跳时重置计数
@Component
public class HeartbeatProcessor {
    public void process(ChannelHandlerContext ctx, Object data) {
        ctx.channel().attr(AttributeKey.valueOf("HEARTBEAT_TIMES")).set(0L);
    }
}
```

### 6.2 Redis连接异常

**问题**：应用关闭时，Redis连接已断开，导致大量异常日志

**解决**：优雅关闭 + 异常分类处理

```java
@PreDestroy
public void shutdown() {
    log.info("IM Server开始停止");
    
    // 设置停止标志
    this.shutdown = true;
    
    // 等待任务完成（最多5秒）
    try {
        Thread.sleep(5000);
    } catch (InterruptedException e) {
        // ignore
    }
    
    // 关闭Netty
    webSocketServer.stop();
    
    log.info("IM Server已停止");
}

// 在消息拉取任务中检查shutdown标志
@Scheduled(fixedRate = 100)
public void pullMessage() {
    if (shutdown) {
        return;  // 已停止，不再拉取
    }
    // ...
}
```

### 6.3 高并发下的并发问题

**问题**：多个线程同时操作UserChannelCtxMap，偶尔出现NullPointerException

**解决**：使用ConcurrentHashMap + 检查null

```java
public static void removeChannelCtx(Long userId, Integer terminal) {
    String key = userId + "_" + terminal;
    ChannelHandlerContext ctx = channelMap.get(key);
    
    // 双重检查，避免并发删除
    if (ctx != null) {
        ChannelHandlerContext removed = channelMap.remove(key);
        if (removed != null) {
            log.info("移除连接 - 用户ID:{}, 终端:{}", userId, terminal);
        }
    }
}
```

---

## 七、成果与总结

### 7.1 性能数据

| 指标 | 数值 |
|------|------|
| 单机并发连接数 | 12,000+ |
| 消息推送延迟 | P95: 150ms, P99: 300ms |
| CPU使用率 | 平均30%，峰值60% |
| 内存使用 | 稳定在2GB左右 |
| 心跳超时率 | <2% |
| 消息送达率 | >99.5% |

### 7.2 技术亮点

1. **高性能**：基于Netty的Reactor模型，单机支持12000+并发
2. **可扩展**：集群化设计，可水平扩展
3. **高可用**：多机部署，单点故障自动切换
4. **低延迟**：Redis MQ + 直接推送，延迟<200ms
5. **易维护**：策略模式 + 工厂模式，代码结构清晰

### 7.3 适用场景

这套方案适合：
- 中小型IM系统（10万在线以内）
- 实时推送场景（订单通知、系统消息）
- 客服系统
- 协同办公

不太适合：
- 超大规模IM（>100万在线）：建议用成熟方案（融云、环信）
- 音视频通话：需要WebRTC，复杂度更高
- 超低延迟（<50ms）：需要优化网络传输层

### 7.4 未来优化

1. **消息可靠性**：增加消息确认机制（ACK）
2. **离线消息**：优化离线消息存储和推送
3. **消息加密**：敏感消息端到端加密
4. **流量控制**：防止客户端发送过多消息攻击服务器

---

## 八、参考资源

- Netty官方文档：https://netty.io/wiki/
- Netty In Action（中文版）
- BoxIM开源项目：https://github.com/bluexsx/box-im
- WebSocket RFC 6455：https://tools.ietf.org/html/rfc6455

---

> 作者：袁剑  
> GitHub: https://github.com/gOODiDEA2002/lark-parent  
> 博客：https://www.cnblogs.com/goodidea  
> 
> 本文基于真实项目经验总结，部分代码参考了开源项目BoxIM。
> 如有问题欢迎交流讨论！

