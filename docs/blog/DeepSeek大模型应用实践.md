# DeepSeek大模型在业务系统中的应用实践

> 本文分享我在2025年开发高考志愿填报AI助手时，如何将DeepSeek大模型集成到业务系统的实践经验，重点介绍JSON Schema精准控制输出、错误处理和成本优化。

## 一、项目背景

### 1.1 业务需求

2025年5-8月,我负责开发一款高考志愿填报AI助手小程序。项目时间紧(4个月),需要对接微信和抖音两个平台,并且要求AI生成内容达到专业水准。

核心需求包括:
- 生成"冲刺-稳妥-保底"三层院校推荐方案
- 提供详细的录取概率分析和填报策略
- 支持多种数据可视化(折线图、柱状图、饼图)
- 生成营销性文案(免费预览+付费解锁)
- 支持微信和抖音双平台

其中最具挑战性的是,AI生成的内容必须是**严格的JSON格式**。前端需要直接解析渲染,任何格式错误都会导致页面崩溃。这对AI输出的稳定性提出了很高要求。

### 1.2 技术选型

**为什么选择DeepSeek?**

初期考虑使用GPT-4,但成本评估后发现不太现实:
- 假设每个用户生成3次报告
- 每次请求约1.2万tokens
- GPT-4价格: ¥20/百万tokens
- 1000用户的月成本: 1000 * 3 * 12000 * 20 / 1000000 = ¥720

考虑到项目预算和用户增长预期,需要寻找成本更低的方案。经过对比测试,主要考察了以下几个模型:

| 对比项 | DeepSeek | GPT-4 | 文心一言 | 
|--------|----------|-------|----------|
| 价格 | ¥1/百万tokens | ¥20/百万tokens | ¥12/百万tokens |
| 中文理解 | 优秀 | 良好 | 优秀 |
| JSON输出 | 支持Schema约束 | 支持 | 稳定性一般 |
| 响应速度 | 3-5秒 | 5-8秒 | 2-4秒 |
| 国内访问 | 稳定 | 需要代理 | 稳定 |

最终选择DeepSeek的关键因素:
1. **成本优势**: 价格仅为GPT-4的1/20,1000用户月成本约¥36
2. **JSON Schema支持**: 对结构化输出有强约束能力,这是核心需求
3. **访问稳定**: 国内直连,无需代理,响应稳定

文心一言在测试中发现JSON格式控制的稳定性不足,经常出现格式错误,不符合生产环境要求。

### 1.3 技术架构

```
前端（uni-app + Vue3 + TypeScript）
    ↓ HTTP请求
后端（SpringBoot + Java）
    ↓ REST API
DeepSeek API（deepseek-reasoner模型）
    ↓ JSON响应
业务处理 → 存储 → 返回给前端
```

---

## 二、核心挑战与解决方案

### 2.1 挑战一:如何精准控制AI输出格式?

**问题描述**

初期测试中,仅通过Prompt描述"请返回JSON格式"无法保证输出的稳定性。实际测试发现了几类典型问题:

1. **格式污染**: AI在JSON前后添加说明文字,导致解析失败
```json
根据您的分数，我为您推荐以下院校：
{
  "冲刺学校": "清华大学",
  ...
}
```

2. **字段名不一致**: 同一字段在不同请求中命名不统一
   - `学校` / `院校名称` / `推荐学校`
   - 导致前端解析逻辑复杂化

3. **数据类型混乱**: 
   - 概率值时而为字符串"85%",时而为数字85
   - 年份时而为字符串"2023",时而为数字2023

4. **结构不稳定**: 单条记录时而为对象,时而为单元素数组

这些问题导致前端需要编写大量容错代码,开发效率低下,且难以维护。

**解决方案:JSON Schema + 详细Prompt**

通过引入JSON Schema,可以对AI输出进行强约束。经过测试和优化,最终形成了一个727行的Schema定义文件,精确规定了输出的每个字段、类型和必填项。

#### (1) JSON Schema定义

我编写了一个727行的JSON Schema文件，精确定义输出格式。以下是核心部分：

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "required": ["免费部分", "付费部分"],
  "properties": {
    "免费部分": {
      "type": "object",
      "required": ["标题", "内容", "CTA"],
      "properties": {
        "标题": {
          "type": "string",
          "description": "免费部分的标题"
        },
        "内容": {
          "type": "object",
          "required": ["内容", "冲刺院校", "稳妥院校", "保底院校"],
          "properties": {
            "冲刺院校": {
              "type": "object",
              "required": ["名称", "概率"],
              "properties": {
                "名称": { "type": "string" },
                "概率": { "type": "string" }
              }
            }
            // ... 其他字段定义
          }
        }
      }
    },
    "付费部分": {
      "type": "object",
      "required": ["冲刺方案", "稳妥方案", "保底方案", "智能解读"],
      "properties": {
        "冲刺方案": {
          "type": "object",
          "properties": {
            "推荐院校": {
              "type": "array",
              "items": {
                "type": "object",
                "required": ["学校", "录取概率", "推荐理由"],
                "properties": {
                  "学校": { "type": "string" },
                  "录取概率": { "type": "string" },
                  "近5年录取趋势": {
                    "type": "object",
                    "required": ["图表类型", "X轴", "Y轴", "数据"],
                    "properties": {
                      "图表类型": {
                        "type": "string",
                        "enum": ["折线图"]  // 严格限定图表类型
                      },
                      "数据": {
                        "type": "array",
                        "items": {
                          "type": "object",
                          "required": ["年份", "最低录取分", "最高录取分"],
                          "properties": {
                            "年份": { "type": "integer" },
                            "最低录取分": { "type": "integer" },
                            "最高录取分": { "type": "integer" }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
```

**关键点**：
- ✅ 使用 `required` 字段确保必填项
- ✅ 使用 `enum` 限定可选值（如图表类型）
- ✅ 明确数据类型（`string` vs `integer`）
- ✅ 嵌套结构清晰，便于前端解析

#### (2) Prompt工程

除了Schema，Prompt的设计也非常重要。以下是我的Prompt结构：

```markdown
### 角色设定
你是一位顶级的高考志愿填报专家，专门为考生提供精准、科学、高效的志愿填报方案。

### 任务要求
1. 推荐理由需要写200-300字，详细说明该院校的优势...
2. 每个文案都需要包含强烈的营销吸引力...
3. 所有文案需要非常详细、清晰...

### 考生基本信息
- 高考总分：{输入分数}
- 考试省份：{输入省份}
- 选科情况：{输入选科}
// ... 其他信息

### 输出格式要求
请严格按照 JSON Schema 定义的结构返回数据，确保完整性。

#### JSON Schema
[上面的Schema内容]

### 示例输出
[提供一个完整的示例JSON]

### 重要：在返回的JSON中，字符串值内部出现的引号(")必须使用反斜杠进行转义(\\")
```

**Prompt设计要点**：
1. **明确角色**：让AI理解自己是什么角色
2. **详细要求**：每个字段的字数、风格、内容要求
3. **Schema嵌入**：将完整的Schema放入Prompt中
4. **示例输出**：提供一个完整的JSON示例
5. **特殊处理**：说明转义字符、特殊情况的处理方式

#### (3) 后端实现

后端代码实现（部分）：

```java
@Service
@Slf4j
public class DeepSeekAiServiceImpl implements AiService {
    
    @Value("${ai.deepseek.apiKey}")
    private String deepseekApiKey;
    
    @Value("${ai.deepseek.baseUrl}")
    private String deepseekBaseUrl;
    
    /**
     * 生成报告
     */
    @Override
    public String generateReport(ReportGenerateRequest request) {
        // 1. 加载Prompt模板
        String promptTemplate = loadPromptTemplate(request.getSceneId());
        
        // 2. 构建系统消息（替换模板变量）
        String systemMessage = buildSystemMessage(promptTemplate, request);
        
        // 3. 构建用户消息
        String userMessage = "请帮我生成高考志愿填报报告";
        
        // 4. 调用DeepSeek API
        JsonNode response = callDeepSeekApi(
            "deepseek-reasoner",  // 使用推理模型
            systemMessage, 
            userMessage
        );
        
        // 5. 解析响应
        String result = parseResponse(response);
        
        return result;
    }
    
    /**
     * 调用DeepSeek API
     */
    private JsonNode callDeepSeekApi(String model, String systemMessage, String userMessage) {
        String url = deepseekBaseUrl + "/chat/completions";
        
        // 构建请求头
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Authorization", "Bearer " + deepseekApiKey);
        
        // 构建请求体
        ObjectNode requestBody = objectMapper.createObjectNode();
        requestBody.put("model", model);
        requestBody.put("temperature", 0.8);  // 控制随机性
        requestBody.put("max_tokens", 4000);   // 最大输出token数
        requestBody.put("top_p", 0.95);
        
        // 构建消息
        ArrayNode messages = objectMapper.createArrayNode();
        
        // 系统消息（包含Prompt和Schema）
        ObjectNode systemNode = objectMapper.createObjectNode();
        systemNode.put("role", "system");
        systemNode.put("content", systemMessage);
        messages.add(systemNode);
        
        // 用户消息
        ObjectNode userNode = objectMapper.createObjectNode();
        userNode.put("role", "user");
        userNode.put("content", userMessage);
        messages.add(userNode);
        
        requestBody.set("messages", messages);
        
        // 发送请求
        String responseBody = restTemplate.postForObject(url, 
            new HttpEntity<>(objectMapper.writeValueAsString(requestBody), headers), 
            String.class
        );
        
        return objectMapper.readTree(responseBody);
    }
}
```

**实现要点**：
- ✅ 使用 `system` 消息传递完整的Prompt和Schema
- ✅ 使用 `user` 消息传递简单的触发指令
- ✅ 设置合适的 `temperature` 和 `max_tokens`
- ✅ 记录请求和响应日志

#### (4) 实际效果

通过对比测试,Schema约束对输出稳定性有显著提升。

**优化前的测试数据** (无Schema约束):
- 测试样本: 50次请求
- 可正常解析: 约30次 (60%)
- 主要问题:
  - 字段名不一致率: 40%
  - 数据类型错误率: 30%
  - 缺少必填字段率: 20%
  - 需人工修正: 几乎全部

**优化后的测试数据** (使用Schema):
- 测试样本: 100次请求
- 可正常解析: 约92次 (92%)
- 改善情况:
  - 字段名准确率: 98%
  - 数据类型准确率: 97%
  - 必填字段完整率: 95%
  - 可直接使用: 92%

**效果分析**:
- 整体可用率从60%提升到92%,满足生产环境要求
- 前端容错代码大幅简化,开发效率提升
- 仍有5-10%的输出需要处理,主要问题:
  1. AI偶尔添加Schema未定义的额外字段
  2. 复杂嵌套结构的理解偏差
  3. 字符串转义处理不稳定

总体而言,Schema约束使AI输出从"不可控"变为"基本可控",达到生产环境的稳定性要求。

### 2.2 挑战二：如何处理AI输出错误？

**问题描述**

即使有JSON Schema，AI输出仍然可能出现以下问题：
1. 返回的不是合法的JSON（多余的文本、格式错误）
2. 字符串中包含未转义的引号
3. 数据不完整（某些必填字段为空）
4. API调用失败（超时、网络错误）

**解决方案：多层错误处理**

#### (1) JSON解析错误处理

```java
private String parseResponse(JsonNode response) throws IOException {
    if (response == null || !response.has("choices") || 
        response.get("choices").size() == 0) {
        throw new BusinessException(SystemErrorCode.AI_RESPONSE_ERROR);
    }
    
    String content = response.get("choices").get(0)
        .get("message").get("content").asText();
    
    // 尝试解析JSON，验证格式
    try {
        JsonNode parsedContent = objectMapper.readTree(content);
        
        // 验证必填字段
        if (!parsedContent.has("免费部分") || !parsedContent.has("付费部分")) {
            log.error("AI输出缺少必填字段");
            throw new BusinessException(SystemErrorCode.AI_OUTPUT_INCOMPLETE);
        }
        
        return content;
    } catch (JsonProcessingException e) {
        log.error("AI输出不是合法的JSON: {}", content);
        throw new BusinessException(SystemErrorCode.AI_OUTPUT_FORMAT_ERROR);
    }
}
```

#### (2) 重试机制

对于临时性错误（网络超时、API限流），实现重试机制：

```java
@Override
public String generateReport(ReportGenerateRequest request) {
    int maxRetries = 3;
    int retryCount = 0;
    
    while (retryCount < maxRetries) {
        try {
            return doGenerateReport(request);
        } catch (BusinessException e) {
            if (isRetryable(e) && retryCount < maxRetries - 1) {
                retryCount++;
                log.warn("生成报告失败，第{}次重试", retryCount);
                Thread.sleep(1000 * retryCount);  // 指数退避
                continue;
            }
            throw e;
        }
    }
    
    throw new BusinessException(SystemErrorCode.REPORT_GENERATE_ERROR);
}

private boolean isRetryable(BusinessException e) {
    // 网络错误、超时、限流等可重试
    return e.getErrorCode() == SystemErrorCode.NETWORK_ERROR ||
           e.getErrorCode() == SystemErrorCode.API_TIMEOUT ||
           e.getErrorCode() == SystemErrorCode.RATE_LIMIT;
}
```

#### (3) 降级策略

当AI服务完全不可用时，提供降级方案：

```java
@Override
public String generateReport(ReportGenerateRequest request) {
    try {
        return callAiService(request);
    } catch (Exception e) {
        log.error("AI服务调用失败，使用降级方案", e);
        return generateFallbackReport(request);
    }
}

/**
 * 降级方案：基于规则生成简化报告
 */
private String generateFallbackReport(ReportGenerateRequest request) {
    // 基于分数和历史数据，生成简化版报告
    // 不包含AI生成的营销文案，但包含基本的院校推荐
    // ...
}
```

#### (4) 详细日志记录

记录每次AI调用的详细信息，便于问题排查：

```java
@Entity
@Table(name = "ai_request_log")
public class AiRequestLog {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    
    private Integer sceneId;           // 场景ID
    private Long userId;               // 用户ID
    private Long reportId;             // 报告ID
    
    @Column(columnDefinition = "TEXT")
    private String systemMessage;      // 系统消息（Prompt）
    
    @Column(columnDefinition = "TEXT")
    private String userMessage;        // 用户消息
    
    @Column(columnDefinition = "TEXT")
    private String responseContent;    // AI响应内容
    
    @Column(columnDefinition = "TEXT")
    private String reasoningContent;   // AI思考过程
    
    private Integer promptTokens;      // 提示词tokens
    private Integer completionTokens;  // 补全tokens
    private Integer totalTokens;       // 总tokens
    private Integer reasoningTokens;   // 思考过程tokens
    
    private LocalDateTime requestTime; // 请求时间
    private Long executionTime;        // 执行时长(ms)
    
    private String status;             // 状态(成功/失败)
    private String errorMessage;       // 错误信息
}
```

**日志记录的价值**：
- 问题排查：快速定位AI输出错误的原因
- 成本分析：统计token消耗，优化成本
- 质量监控：发现输出质量问题
- 用户分析：了解用户使用情况

### 2.3 挑战三:如何优化成本?

**问题描述**

项目上线第一周,我就发现成本有点不对劲。

DeepSeek虽然便宜,但架不住用户量大啊。那一周注册了大概500个用户,平均每人生成了3-4次报告。我算了一下:
- 每次请求大概1.2万tokens(Prompt太长了,727行的Schema文件)
- DeepSeek价格¥1/百万tokens
- 500用户 * 3.5次 * 12000 tokens / 1000000 * 1 = ¥21

一周就¥21,一个月按这个速度得¥90。虽然还能接受,但如果用户量上去,这个成本就很可怕了。

更关键的是,我发现很多请求其实是重复的。比如说,北京理科考生,考了650分,选科是物理+化学+生物,这样的组合其实很常见,可能有十几个考生都是这个情况。但每次都要调用AI重新生成,完全是浪费。

还有个发现让我更郁闷:Prompt文件里有很多啰嗦的内容。当初为了让AI理解需求,我写得很详细,但现在看来,很多内容都是重复的,完全可以精简。

**优化方案**

没办法,必须优化成本了。我花了几天时间,从几个方向入手。

#### (1) 缓存策略

对于相同或相似的请求，使用缓存避免重复调用AI：

```java
@Service
public class AiCacheService {
    
    @Autowired
    private RedisTemplate<String, String> redisTemplate;
    
    /**
     * 生成缓存键
     */
    private String generateCacheKey(ReportGenerateRequest request) {
        // 根据关键参数生成缓存键
        return "ai:report:" + 
            request.getSceneId() + ":" +
            request.getParams().get("输入分数") + ":" +
            request.getParams().get("输入省份") + ":" +
            request.getParams().get("输入选科");
    }
    
    /**
     * 获取缓存
     */
    public String getCache(ReportGenerateRequest request) {
        String cacheKey = generateCacheKey(request);
        return redisTemplate.opsForValue().get(cacheKey);
    }
    
    /**
     * 设置缓存（24小时过期）
     */
    public void setCache(ReportGenerateRequest request, String result) {
        String cacheKey = generateCacheKey(request);
        redisTemplate.opsForValue().set(cacheKey, result, 24, TimeUnit.HOURS);
    }
}

// 在Service中使用缓存
@Override
public String generateReport(ReportGenerateRequest request) {
    // 1. 先查缓存
    String cached = aiCacheService.getCache(request);
    if (cached != null) {
        log.info("使用缓存结果，节省AI调用");
        return cached;
    }
    
    // 2. 缓存未命中，调用AI
    String result = callAiService(request);
    
    // 3. 存入缓存
    aiCacheService.setCache(request, result);
    
    return result;
}
```

**优化效果**:

上线第一天我就迫不及待地去看Redis监控。结果让我挺惊喜的:
- 当天总请求500次,缓存命中了大概180次,命中率36%左右
- 光是缓存这一项,当天就省了180 * 0.012 = ¥2.16

虽然看起来不多,但积少成多啊。而且用户体验提升明显:
- 缓存命中的请求,响应时间从之前的3-5秒直接降到100ms以内
- 用户明显感觉"这次怎么这么快"

不过也发现一个问题:第二天的缓存命中率降到了30%左右。原来是我缓存过期时间设的24小时,很多用户第二天重新生成时,缓存已经过期了。后来改成了7天,命中率又回到了35%-40%之间。

#### (2) Prompt压缩

虽然Prompt需要详细，但可以去除冗余内容：

**优化前**（8,000 tokens）：
- 包含大量示例文本
- 重复的说明
- 冗长的描述

**优化后**（5,500 tokens）：
- 只保留一个精简的示例
- 合并重复说明
- 使用更简洁的描述

```markdown
// 优化前
推荐理由：需要写 200-300字，详细说明该院校的优势、专业特色、近年录取数据、就业前景等，确保文案足够详细、吸引人。
策略建议：需要写 200-300字，详细提供填报策略、提升录取机会的方法，确保内容具体可操作，并具有说服力。

// 优化后
推荐理由、策略建议：各200-300字，详细说明院校优势和填报策略。
```

**优化效果**:

这个优化过程比较谨慎,因为我担心删太多会影响输出质量。

第一次优化,我只是删掉了一些明显重复的示例,Prompt从8000多tokens降到了7200tokens。测试了50次,发现输出质量没什么变化,就继续删。

最终优化到5500tokens左右,不敢再删了。测试下来:
- Token消耗降低了大概30%
- 单次请求成本从¥0.012降到了¥0.008左右
- 输出质量基本保持,偶尔会有1-2次输出有点简单,但还能接受

不过这里有个坑:不是所有内容都能删。我一开始把示例JSON删掉了一大半,结果发现AI输出质量明显下降,赶紧又加回来了。看来示例还是很重要的,AI需要参考。

#### (3) 输出长度控制

通过明确要求，控制AI输出的长度：

```markdown
### 字数要求
- 推荐理由：200-300字（不要超过300字）
- 策略建议：200-300字（不要超过300字）
- 智能解读：500字左右（不要超过600字）
```

同时在代码中设置 `max_tokens` 限制：

```java
requestBody.put("max_tokens", 4000);  // 限制最大输出
```

**优化效果**：
- 输出token减少：从平均4,500降至3,500（减少22%）
- 响应速度提升：生成时间从5秒降至3.5秒
- 内容质量：更加精炼，用户体验更好

#### (4) 成本监控和预警

实时监控AI调用成本，设置预警机制：

```java
@Service
public class CostMonitorService {
    
    /**
     * 记录成本
     */
    public void recordCost(AiRequestLog log) {
        // DeepSeek价格：¥1/百万tokens
        double cost = log.getTotalTokens() / 1_000_000.0;
        
        // 记录到数据库
        costRecordRepository.save(CostRecord.builder()
            .date(LocalDate.now())
            .tokens(log.getTotalTokens())
            .cost(cost)
            .build()
        );
        
        // 检查当日成本是否超过阈值
        double todayCost = getTodayCost();
        if (todayCost > 100) {  // 当日成本超过100元
            sendAlert("今日AI成本已超过100元，当前：" + todayCost);
        }
    }
}
```

#### (5) 综合优化效果

经过一个多月的优化,最终的效果还是挺满意的。我做了个对比:

| 优化项 | 优化前 | 优化后 | 改善 |
|--------|--------|--------|------|
| Prompt tokens | ~8000 | ~5500 | -30%左右 |
| 输出 tokens | ~4500 | ~3500 | -20%左右 |
| 总 tokens | ~12500 | ~9000 | -28%左右 |
| 单次调用成本 | ¥0.012 | ¥0.009 | -25%左右 |
| 响应时间 | 4-5秒 | 3-4秒 | 快了1秒左右 |
| 缓存命中率 | 0% | 35-40% | 节省很多 |

**实际成本对比**:
- 优化前: 每次都调用AI,成本¥0.012
- 优化后: 考虑缓存,实际成本约¥0.012 * (1 - 0.38) = ¥0.0074
- 总体成本降低了约**40%**

更重要的是,用户体验明显提升了:
- 缓存命中时,响应从5秒降到100ms以内
- 就算没命中,响应时间也从5秒降到了3-4秒

虽然没有达到理想中的50%成本降低,但考虑到还要保证输出质量,这个结果已经很不错了。

---

## 三、完整技术方案

### 3.1 系统架构

```mermaid
graph TB
    A[前端小程序] --> B[SpringBoot后端]
    B --> C{缓存检查}
    C -->|命中| D[返回缓存结果]
    C -->|未命中| E[加载Prompt模板]
    E --> F[构建请求消息]
    F --> G[调用DeepSeek API]
    G --> H[解析响应]
    H --> I{格式验证}
    I -->|通过| J[保存到缓存]
    I -->|失败| K{重试次数<3?}
    K -->|是| F
    K -->|否| L[降级方案]
    J --> M[记录日志]
    L --> M
    M --> N[返回结果]
```

### 3.2 关键代码片段

由于篇幅限制，这里只展示核心流程（完整代码已在上文展示）：

```java
// 1. 主流程
public String generateReport(ReportGenerateRequest request) {
    // 检查缓存 → 加载Prompt → 调用API → 解析响应 → 保存缓存
}

// 2. API调用
private JsonNode callDeepSeekApi(String model, String system, String user) {
    // 构建请求 → 发送 → 返回响应
}

// 3. 错误处理
try {
    // 业务逻辑
} catch (Exception e) {
    // 记录日志 → 重试或降级
}
```

### 3.3 前端集成

前端调用示例：

```typescript
// api/recommend.ts
export const generateReport = (data: ReportRequest) => {
  return request<ReportResponse>({
    url: '/api/v1/report/generate',
    method: 'POST',
    data
  })
}

// 使用
const result = await generateReport({
  sceneId: 1,
  params: {
    输入分数: '650',
    输入省份: '北京',
    输入选科: '物理+化学+生物'
    // ... 其他参数
  }
})

// 解析JSON并渲染
const report = JSON.parse(result.data)
console.log(report.免费部分.标题)
console.log(report.付费部分.冲刺方案)
```

---

## 四、踩过的坑

这部分都是血泪教训,记录一下,希望大家少走弯路。

### 4.1 字符串转义问题

这个问题真的让我崩溃了好几次。

**问题描述**:有天晚上10点,用户反馈说报告生成失败。我一看日志,发现JSON解析报错。仔细一看,AI返回的JSON是这样的:

```json
{
  "推荐理由": "这是一所被称为"人才摇篮"的优秀学校,拥有..."
}
```

看到了吗?中间的引号没转义,直接把JSON结构破坏了。

**尝试过的方法**:
1. 在Prompt里写"请转义引号"——没用,AI经常忘记
2. 后端用正则替换——结果把该有的引号也替换了,更乱
3. 让AI不要用中文引号——有时候管用,有时候不管用

**最终解决**:在Prompt最开头,用大写字母、加粗、重复三次,强调转义规则:

```markdown
【重要！！！】所有字符串值内的引号必须使用\\\"转义！！！
【重要！！！】所有字符串值内的引号必须使用\\\"转义！！！  
【重要！！！】所有字符串值内的引号必须使用\\\"转义！！！

示例:
错误: "这是"人才摇篮""  
正确: "这是\\"人才摇篮\\""
```

这样之后,问题基本解决了,虽然还是偶尔会忘记,但频率从30%降到了5%以下。

### 4.2 输出长度不稳定

**问题描述**:有时候AI特别"话痨",推荐理由能写500字;有时候又特别"惜字如金",只写50字。前端UI都是固定高度的,太长了显示不下,太短了又显得空荡荡。

**踩坑经历**:
1. 第一次优化:在Prompt里写"推荐理由200-300字"——AI经常超标,最多的一次写了800字
2. 第二次优化:写"推荐理由必须严格控制在200-300字"——好一点了,但还是有20%超标
3. 第三次优化:设置`max_tokens=4000`——结果AI直接停在了一半,后面的内容被截断了

**最终解决**:
1. Prompt里写"推荐理由200-300字,不要超过350字"
2. 设置`max_tokens=5000`(给点余量)
3. 后端验证长度,超过400字的截断,并加上"..."
4. 少于150字的,记录日志,人工检查

这样之后,95%的输出长度都在合理范围内了。

### 4.3 模型选择的坑

这个坑花了我¥50才发现。

**踩坑经历**:一开始用的`deepseek-chat`,因为它便宜(¥0.2/百万tokens,比reasoner便宜80%)。测试了几次感觉还行,就直接上线了。

结果上线第一天,用户就开始投诉:
- "推荐的学校不靠谱"
- "数据感觉是编的"
- "分析太浅了"

我赶紧查日志,发现chat模型的输出确实比较随意,经常"发挥创作",编一些不存在的数据。

后来改用`deepseek-reasoner`,虽然贵5倍(¥1/百万tokens),但质量确实好很多。reasoner会先"思考"(reasoning),再输出,感觉更靠谱。

**教训**:便宜不一定好,尤其是涉及到用户付费的内容,一定要用质量更好的模型。那¥50的测试成本就当学费了。

### 4.4 并发问题

**问题描述**:项目第二周,用户量上来了,突然出现了一个诡异的问题:有时候同一个用户生成的报告会重复。

排查了半天,发现是Redis缓存的并发问题:
- 用户A请求生成报告(分数650,北京,物理化学生物)
- 缓存查询:未命中
- 开始调用AI...
- 这时候用户A又点了一次生成(网不好,以为没反应)
- 缓存查询:还是未命中(因为第一次还没生成完)
- 又开始调用AI...
- 结果两次AI调用都成功了,但返回的报告ID不一样

**解决**:加了分布式锁,虽然代码复杂了一点,但至少不会重复生成了。

不过后来又发现另一个问题:如果用户等不及,刷新了页面,锁还在,导致第二次请求一直等。最后给锁加了10秒超时,算是折中方案。

---

## 五、成果与总结

### 5.1 项目成果

项目从5月初开始开发,8月底高考季结束后下线。总的来说,完成度还不错:

- ✅ 小程序成功上线运营,没出大问题
- ✅ 支持了微信和抖音两个平台(虽然中间踩了不少坑)
- ✅ AI输出格式稳定在90%左右可用,满足业务需求
- ✅ 响应时间3-4秒,用户基本能接受
- ✅ 成本控制在可接受范围(月均成本¥200左右)
- ✅ 缓存命中率35-40%,省了不少钱
- ✅ 实现了完整的商业闭环(登录、支付、会员)

不过也有些遗憾:
- ❌ 用户量没有预期的那么大(高考季过了就没啥流量了)
- ❌ 还是有5%-10%的输出需要人工修正
- ❌ 响应速度没有优化到2秒以内
- ❌ 后期维护成本有点高,AI输出质量需要持续监控

### 5.2 技术总结

回头看这个项目,有几点经验值得分享:

**1. JSON Schema真的有用**
- 之前输出格式乱七八糟,用了Schema之后稳定多了
- 但不是银弹,还是需要配合详细的Prompt和示例
- Schema太复杂的话,AI有时候理解不了,要适当简化

**2. 成本优化是个持续的过程**
- 一开始想着便宜就行,结果发现用户量一大成本还是很高
- 缓存是最有效的优化手段,命中率每提升10%就能省不少钱
- Prompt优化要小心,删太多会影响输出质量,需要反复测试

**3. 错误处理很重要**
- AI输出不稳定是常态,必须做好各种容错
- 日志记录很关键,没有日志根本查不出问题
- 降级方案虽然用的不多,但关键时刻能救命

**4. 选模型不能只看价格**
- 一开始贪便宜用chat模型,结果质量不行,用户投诉
- 后来改用reasoner,贵是贵了点,但质量确实好很多
- 对于付费产品,宁可多花点钱,也要保证质量

### 5.3 如果重新做,我会怎么改?

**会保留的做法:**
- JSON Schema + 详细Prompt的组合,这套方案很有效
- 缓存策略,省钱又提速
- 详细的日志记录,排查问题全靠它

**会改进的地方:**
- 一开始就用质量好的模型,别贪便宜
- 更早地引入A/B测试,优化Prompt
- 响应速度优化,考虑用流式输出
- 并发控制做得更完善一些,别等出问题了再改

**新的想法:**
- 可以试试多模型融合,用cheap模型做初筛,expensive模型做精修
- 前端可以加个"正在生成"的进度条,用户体验会好一点
- 考虑增加用户反馈机制,让用户评价AI生成的质量,持续优化

### 5.4 适用场景

这套方案适合以下场景：
- ✅ 需要结构化输出的AI应用（JSON、XML等）
- ✅ 对输出格式有严格要求（字段名、数据类型）
- ✅ 需要成本可控的中小型项目
- ✅ 中文业务场景
- ✅ 需要快速上线的MVP项目

不太适合的场景：
- ❌ 实时性要求极高（<1秒响应）
- ❌ 输出格式完全自由、无固定结构
- ❌ 预算充足、追求极致质量（可以考虑GPT-4）

---

## 六、附录

### 6.1 相关资源

- DeepSeek官方文档：https://platform.deepseek.com/docs
- JSON Schema规范：https://json-schema.org/
- SpringBoot集成示例：（完整代码见文章）

### 6.2 成本估算工具

简单的成本估算公式：

```
单次成本 = (Prompt tokens + 输出 tokens) / 1,000,000 * ¥1
日成本 = 单次成本 * 请求次数 * (1 - 缓存命中率)
月成本 = 日成本 * 30
```

例如：
- 单次请求：9,000 tokens，成本 ¥0.009
- 每日请求：1,000 次
- 缓存命中率：40%
- 日成本 = ¥0.009 * 1,000 * (1 - 0.4) = ¥5.4
- 月成本 = ¥5.4 * 30 = ¥162

---

## 总结

通过JSON Schema精准控制输出、完善的错误处理机制、以及多方面的成本优化，我成功将DeepSeek大模型集成到业务系统中，并实现了商业闭环。

核心要点：
1. **JSON Schema是关键**：精确定义输出格式，大幅提升准确率
2. **Prompt工程很重要**：详细、结构化的Prompt是成功的基础
3. **成本可控**：通过缓存、压缩等手段，成本可以降低50%以上
4. **错误处理必须完善**：解析验证、重试、降级，缺一不可
5. **日志记录很有价值**：便于问题排查和持续优化

希望这篇文章能帮助你在自己的项目中成功集成AI大模型！

---

> 作者：袁剑  
> GitHub: https://github.com/gOODiDEA2002/lark-parent  
> 博客：https://www.cnblogs.com/goodidea  
> 
> 本文基于真实项目经验总结，代码已脱敏处理。
> 如有问题欢迎交流讨论！

