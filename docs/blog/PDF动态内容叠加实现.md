# PDF动态内容叠加实现

> 本文分享如何基于Apache PDFBox实现PDF动态内容叠加系统,包括文本、图片、签名章、二维码等元素的精确定位和渲染,解决合同、发票、证书等场景的PDF生成需求。

## 一、业务背景

### 1.1 需求描述

在电商SaaS系统中,需要动态生成各类PDF文档:

**典型场景**:
- **采购合同**: 固定模板+动态填充(甲乙双方信息、商品清单、金额等)
- **发货单**: 固定模板+动态内容(订单号、收货地址、物流信息等)
- **结算账单**: 固定模板+动态表格(明细、统计、签章等)
- **证书凭证**: 固定模板+用户信息+二维码

**传统方案的问题**:
1. **使用Word模板**:
   - 格式容易错乱
   - 转PDF效果不稳定
   - 字体、图片渲染问题

2. **HTML转PDF**:
   - 样式兼容性差
   - 中文字体支持不好
   - 生成速度慢

3. **在线编辑器**:
   - 依赖第三方服务
   - 成本高
   - 数据隐私风险

**本方案优势**:
- 使用PDF模板,所见即所得
- 精确控制文本、图片位置
- 支持中文、特殊字体
- 纯后端生成,性能高

---

## 二、系统架构设计

### 2.1 整体架构

```mermaid
graph TB
    subgraph 模板管理
        A[模板上传]
        B[坐标标注]
        C[(模板存储)]
    end
    
    subgraph PDF生成服务
        D[生成请求]
        E[模板加载]
        F[内容渲染]
        G[文本叠加]
        H[图片叠加]
        I[二维码生成]
        J[签名章叠加]
    end
    
    subgraph 输出
        K[OSS存储]
        L[文件下载]
    end
    
    A --> C
    B --> C
    D --> E
    E --> C
    E --> F
    F --> G
    F --> H
    F --> I
    F --> J
    G --> K
    H --> K
    I --> K
    J --> K
    K --> L
```

**核心组件**:
- **模板管理**: 上传PDF模板,配置叠加位置
- **Apache PDFBox**: PDF操作核心库
- **ZXing**: 二维码生成
- **OSS**: 存储生成的PDF文件

### 2.2 数据模型

```sql
-- PDF模板表
CREATE TABLE `pdf_template` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `template_code` varchar(64) NOT NULL COMMENT '模板编码',
  `template_name` varchar(255) NOT NULL COMMENT '模板名称',
  `template_type` varchar(32) NOT NULL COMMENT '模板类型:contract,invoice,certificate',
  `template_url` varchar(512) NOT NULL COMMENT '模板文件URL',
  `config_json` text COMMENT '叠加配置JSON',
  `status` tinyint(1) NOT NULL DEFAULT 1 COMMENT '状态:1-启用,2-禁用',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  `update_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_template_code` (`template_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PDF模板表';

-- PDF生成记录表
CREATE TABLE `pdf_generate_record` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  `template_code` varchar(64) NOT NULL COMMENT '模板编码',
  `business_type` varchar(32) NOT NULL COMMENT '业务类型',
  `business_id` bigint(20) NOT NULL COMMENT '业务ID',
  `file_url` varchar(512) DEFAULT NULL COMMENT '生成文件URL',
  `status` tinyint(1) NOT NULL DEFAULT 1 COMMENT '状态:1-生成中,2-成功,3-失败',
  `error_msg` varchar(512) DEFAULT NULL COMMENT '错误信息',
  `create_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`),
  KEY `idx_business` (`business_type`, `business_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='PDF生成记录表';
```

**配置JSON示例**:
```json
{
  "elements": [
    {
      "type": "text",
      "field": "contractNo",
      "page": 1,
      "x": 200,
      "y": 700,
      "fontSize": 12,
      "fontColor": "#000000",
      "fontFamily": "SimSun"
    },
    {
      "type": "image",
      "field": "companyLogo",
      "page": 1,
      "x": 50,
      "y": 750,
      "width": 100,
      "height": 50
    },
    {
      "type": "qrcode",
      "field": "contractUrl",
      "page": 1,
      "x": 450,
      "y": 50,
      "size": 100
    }
  ]
}
```

---

## 三、核心功能实现

### 3.1 PDF内容叠加引擎

```java
@Service
@RequiredArgsConstructor
@Slf4j
public class PdfOverlayServiceImpl implements PdfOverlayService {
    
    private final OssService ossService;
    private final PdfTemplateMapper templateMapper;
    
    /**
     * 生成PDF
     */
    @Override
    public String generatePdf(String templateCode, Map<String, Object> data) {
        try {
            // 1. 加载模板
            PdfTemplate template = templateMapper.selectByTemplateCode(templateCode);
            if (template == null) {
                throw new BusinessException("模板不存在:" + templateCode);
            }
            
            // 2. 下载模板文件
            byte[] templateBytes = ossService.downloadFile(template.getTemplateUrl());
            
            // 3. 解析配置
            PdfConfig config = parseConfig(template.getConfigJson());
            
            // 4. 加载PDF文档
            try (PDDocument document = PDDocument.load(templateBytes)) {
                // 5. 遍历配置元素,逐个叠加
                for (PdfElement element : config.getElements()) {
                    overlayElement(document, element, data);
                }
                
                // 6. 保存到临时文件
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                document.save(output);
                byte[] pdfBytes = output.toByteArray();
                
                // 7. 上传到OSS
                String fileName = "generated/" + UUID.randomUUID() + ".pdf";
                String fileUrl = ossService.uploadFile(fileName, pdfBytes);
                
                log.info("PDF生成成功,模板:{},URL:{}", templateCode, fileUrl);
                return fileUrl;
            }
            
        } catch (Exception e) {
            log.error("PDF生成失败,模板:{}", templateCode, e);
            throw new BusinessException("PDF生成失败", e);
        }
    }
    
    /**
     * 叠加单个元素
     */
    private void overlayElement(PDDocument document, PdfElement element, 
                               Map<String, Object> data) throws Exception {
        switch (element.getType()) {
            case "text":
                overlayText(document, element, data);
                break;
            case "image":
                overlayImage(document, element, data);
                break;
            case "qrcode":
                overlayQrCode(document, element, data);
                break;
            case "seal":
                overlaySeal(document, element, data);
                break;
            default:
                log.warn("未知的元素类型:{}", element.getType());
        }
    }
}
```

### 3.2 文本叠加

```java
/**
 * 叠加文本
 */
private void overlayText(PDDocument document, PdfElement element, 
                        Map<String, Object> data) throws Exception {
    // 获取数据
    Object value = data.get(element.getField());
    if (value == null) {
        log.warn("字段{}的值为空", element.getField());
        return;
    }
    String text = value.toString();
    
    // 获取页面
    int pageIndex = element.getPage() - 1;
    PDPage page = document.getPage(pageIndex);
    
    // 加载字体
    PDFont font = loadFont(document, element.getFontFamily());
    
    // 创建内容流
    try (PDPageContentStream contentStream = new PDPageContentStream(
        document, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
        
        contentStream.beginText();
        
        // 设置字体和大小
        contentStream.setFont(font, element.getFontSize());
        
        // 设置颜色
        Color color = parseColor(element.getFontColor());
        contentStream.setNonStrokingColor(color);
        
        // 设置位置(注意:PDF坐标系原点在左下角)
        float x = element.getX();
        float y = page.getMediaBox().getHeight() - element.getY();
        contentStream.newLineAtOffset(x, y);
        
        // 绘制文本
        contentStream.showText(text);
        
        contentStream.endText();
    }
    
    log.debug("文本叠加成功,字段:{},值:{}", element.getField(), text);
}

/**
 * 加载字体
 */
private PDFont loadFont(PDDocument document, String fontFamily) throws Exception {
    // 根据字体名称加载
    switch (fontFamily) {
        case "SimSun":
            // 加载宋体(需要ttf文件)
            InputStream fontStream = getClass().getResourceAsStream("/fonts/simsun.ttf");
            return PDType0Font.load(document, fontStream);
            
        case "SimHei":
            // 加载黑体
            InputStream heiStream = getClass().getResourceAsStream("/fonts/simhei.ttf");
            return PDType0Font.load(document, heiStream);
            
        default:
            // 默认使用Helvetica(不支持中文)
            return PDType1Font.HELVETICA;
    }
}

/**
 * 解析颜色
 */
private Color parseColor(String colorStr) {
    if (colorStr.startsWith("#")) {
        return Color.decode(colorStr);
    }
    return Color.BLACK;
}
```

### 3.3 图片叠加

```java
/**
 * 叠加图片
 */
private void overlayImage(PDDocument document, PdfElement element, 
                         Map<String, Object> data) throws Exception {
    // 获取图片URL
    Object value = data.get(element.getField());
    if (value == null) {
        log.warn("字段{}的图片URL为空", element.getField());
        return;
    }
    String imageUrl = value.toString();
    
    // 下载图片
    byte[] imageBytes = ossService.downloadFile(imageUrl);
    
    // 创建PDImageXObject
    PDImageXObject pdImage = PDImageXObject.createFromByteArray(
        document, imageBytes, null);
    
    // 获取页面
    int pageIndex = element.getPage() - 1;
    PDPage page = document.getPage(pageIndex);
    
    // 创建内容流
    try (PDPageContentStream contentStream = new PDPageContentStream(
        document, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
        
        // 计算位置(注意Y轴翻转)
        float x = element.getX();
        float y = page.getMediaBox().getHeight() - element.getY() - element.getHeight();
        
        // 绘制图片
        contentStream.drawImage(pdImage, x, y, element.getWidth(), element.getHeight());
    }
    
    log.debug("图片叠加成功,字段:{},URL:{}", element.getField(), imageUrl);
}
```

### 3.4 二维码生成和叠加

```java
/**
 * 叠加二维码
 */
private void overlayQrCode(PDDocument document, PdfElement element, 
                          Map<String, Object> data) throws Exception {
    // 获取二维码内容
    Object value = data.get(element.getField());
    if (value == null) {
        log.warn("字段{}的二维码内容为空", element.getField());
        return;
    }
    String content = value.toString();
    
    // 生成二维码
    byte[] qrCodeBytes = generateQrCode(content, element.getSize());
    
    // 创建PDImageXObject
    PDImageXObject pdImage = PDImageXObject.createFromByteArray(
        document, qrCodeBytes, null);
    
    // 获取页面
    int pageIndex = element.getPage() - 1;
    PDPage page = document.getPage(pageIndex);
    
    // 创建内容流
    try (PDPageContentStream contentStream = new PDPageContentStream(
        document, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
        
        // 计算位置
        float x = element.getX();
        float y = page.getMediaBox().getHeight() - element.getY() - element.getSize();
        
        // 绘制二维码
        contentStream.drawImage(pdImage, x, y, element.getSize(), element.getSize());
    }
    
    log.debug("二维码叠加成功,字段:{},内容:{}", element.getField(), content);
}

/**
 * 生成二维码
 */
private byte[] generateQrCode(String content, int size) throws Exception {
    Map<EncodeHintType, Object> hints = new HashMap<>();
    hints.put(EncodeHintType.ERROR_CORRECTION, ErrorCorrectionLevel.H);
    hints.put(EncodeHintType.CHARACTER_SET, "UTF-8");
    hints.put(EncodeHintType.MARGIN, 1);
    
    BitMatrix bitMatrix = new MultiFormatWriter().encode(
        content,
        BarcodeFormat.QR_CODE,
        size,
        size,
        hints
    );
    
    BufferedImage image = new BufferedImage(size, size, BufferedImage.TYPE_INT_RGB);
    for (int x = 0; x < size; x++) {
        for (int y = 0; y < size; y++) {
            image.setRGB(x, y, bitMatrix.get(x, y) ? 0xFF000000 : 0xFFFFFFFF);
        }
    }
    
    ByteArrayOutputStream output = new ByteArrayOutputStream();
    ImageIO.write(image, "PNG", output);
    return output.toByteArray();
}
```

### 3.5 签名章叠加

```java
/**
 * 叠加签名章
 */
private void overlaySeal(PDDocument document, PdfElement element, 
                        Map<String, Object> data) throws Exception {
    // 获取签名章图片URL
    Object value = data.get(element.getField());
    if (value == null) {
        log.warn("字段{}的签名章URL为空", element.getField());
        return;
    }
    String sealUrl = value.toString();
    
    // 下载签名章(通常是PNG透明背景)
    byte[] sealBytes = ossService.downloadFile(sealUrl);
    
    // 创建PDImageXObject
    PDImageXObject pdImage = PDImageXObject.createFromByteArray(
        document, sealBytes, null);
    
    // 获取页面
    int pageIndex = element.getPage() - 1;
    PDPage page = document.getPage(pageIndex);
    
    // 创建内容流
    try (PDPageContentStream contentStream = new PDPageContentStream(
        document, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
        
        // 设置透明度(如果需要)
        PDExtendedGraphicsState graphicsState = new PDExtendedGraphicsState();
        graphicsState.setNonStrokingAlphaConstant(0.8f); // 80%不透明度
        contentStream.setGraphicsStateParameters(graphicsState);
        
        // 计算位置
        float x = element.getX();
        float y = page.getMediaBox().getHeight() - element.getY() - element.getHeight();
        
        // 绘制签名章
        contentStream.drawImage(pdImage, x, y, element.getWidth(), element.getHeight());
    }
    
    log.debug("签名章叠加成功,字段:{},URL:{}", element.getField(), sealUrl);
}
```

---

## 四、高级功能

### 4.1 多行文本处理

```java
/**
 * 叠加多行文本(自动换行)
 */
private void overlayMultiLineText(PDDocument document, PdfElement element, 
                                 Map<String, Object> data) throws Exception {
    Object value = data.get(element.getField());
    if (value == null) return;
    
    String text = value.toString();
    int pageIndex = element.getPage() - 1;
    PDPage page = document.getPage(pageIndex);
    PDFont font = loadFont(document, element.getFontFamily());
    
    // 计算每行最大宽度
    float maxWidth = element.getMaxWidth() != null ? element.getMaxWidth() : 400f;
    float fontSize = element.getFontSize();
    float leading = fontSize * 1.5f; // 行间距
    
    // 分行
    List<String> lines = splitTextIntoLines(text, font, fontSize, maxWidth);
    
    // 绘制
    try (PDPageContentStream contentStream = new PDPageContentStream(
        document, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
        
        contentStream.beginText();
        contentStream.setFont(font, fontSize);
        contentStream.setNonStrokingColor(parseColor(element.getFontColor()));
        
        float x = element.getX();
        float y = page.getMediaBox().getHeight() - element.getY();
        contentStream.newLineAtOffset(x, y);
        
        for (int i = 0; i < lines.size(); i++) {
            contentStream.showText(lines.get(i));
            
            if (i < lines.size() - 1) {
                // 换行
                contentStream.newLineAtOffset(0, -leading);
            }
        }
        
        contentStream.endText();
    }
}

/**
 * 文本分行
 */
private List<String> splitTextIntoLines(String text, PDFont font, 
                                       float fontSize, float maxWidth) throws Exception {
    List<String> lines = new ArrayList<>();
    StringBuilder currentLine = new StringBuilder();
    
    for (char c : text.toCharArray()) {
        String testLine = currentLine.toString() + c;
        float width = font.getStringWidth(testLine) / 1000 * fontSize;
        
        if (width > maxWidth) {
            // 当前行已满,换行
            lines.add(currentLine.toString());
            currentLine = new StringBuilder(String.valueOf(c));
        } else {
            currentLine.append(c);
        }
    }
    
    if (currentLine.length() > 0) {
        lines.add(currentLine.toString());
    }
    
    return lines;
}
```

### 4.2 表格绘制

```java
/**
 * 绘制表格
 */
private void drawTable(PDDocument document, PdfElement element, 
                      Map<String, Object> data) throws Exception {
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> tableData = 
        (List<Map<String, Object>>) data.get(element.getField());
    
    if (tableData == null || tableData.isEmpty()) return;
    
    int pageIndex = element.getPage() - 1;
    PDPage page = document.getPage(pageIndex);
    PDFont font = loadFont(document, element.getFontFamily());
    float fontSize = element.getFontSize();
    
    try (PDPageContentStream contentStream = new PDPageContentStream(
        document, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
        
        float startX = element.getX();
        float startY = page.getMediaBox().getHeight() - element.getY();
        float cellHeight = 20f;
        float cellWidth = 100f;
        
        // 绘制表格线
        for (int i = 0; i <= tableData.size(); i++) {
            float y = startY - i * cellHeight;
            contentStream.moveTo(startX, y);
            contentStream.lineTo(startX + cellWidth * 3, y); // 假设3列
            contentStream.stroke();
        }
        
        // 绘制垂直线
        for (int i = 0; i <= 3; i++) {
            float x = startX + i * cellWidth;
            contentStream.moveTo(x, startY);
            contentStream.lineTo(x, startY - tableData.size() * cellHeight);
            contentStream.stroke();
        }
        
        // 填充数据
        contentStream.setFont(font, fontSize);
        for (int i = 0; i < tableData.size(); i++) {
            Map<String, Object> row = tableData.get(i);
            float y = startY - (i + 0.7f) * cellHeight;
            
            contentStream.beginText();
            contentStream.newLineAtOffset(startX + 5, y);
            contentStream.showText(row.get("column1").toString());
            contentStream.endText();
            
            // 其他列...
        }
    }
}
```

### 4.3 水印添加

```java
/**
 * 添加水印
 */
private void addWatermark(PDDocument document, String watermarkText) throws Exception {
    PDFont font = PDType1Font.HELVETICA_BOLD;
    float fontSize = 60f;
    
    for (PDPage page : document.getPages()) {
        try (PDPageContentStream contentStream = new PDPageContentStream(
            document, page, PDPageContentStream.AppendMode.APPEND, true, true)) {
            
            // 设置透明度
            PDExtendedGraphicsState graphicsState = new PDExtendedGraphicsState();
            graphicsState.setNonStrokingAlphaConstant(0.2f); // 20%不透明度
            contentStream.setGraphicsStateParameters(graphicsState);
            
            // 计算文本宽度
            float textWidth = font.getStringWidth(watermarkText) / 1000 * fontSize;
            
            // 计算中心位置
            PDRectangle mediaBox = page.getMediaBox();
            float centerX = mediaBox.getWidth() / 2;
            float centerY = mediaBox.getHeight() / 2;
            
            // 旋转45度
            contentStream.beginText();
            contentStream.setFont(font, fontSize);
            contentStream.setNonStrokingColor(Color.LIGHT_GRAY);
            
            // 变换矩阵:平移到中心,旋转45度
            contentStream.setTextMatrix(
                Matrix.getRotateInstance(Math.toRadians(45), centerX, centerY)
            );
            contentStream.newLineAtOffset(-textWidth / 2, 0);
            contentStream.showText(watermarkText);
            contentStream.endText();
        }
    }
}
```

---

## 五、性能优化

### 5.1 模板缓存

```java
@Component
@RequiredArgsConstructor
public class PdfTemplateCache {
    
    private final LoadingCache<String, byte[]> templateCache = CacheBuilder.newBuilder()
        .maximumSize(100)
        .expireAfterAccess(1, TimeUnit.HOURS)
        .build(new CacheLoader<String, byte[]>() {
            @Override
            public byte[] load(String templateUrl) throws Exception {
                return ossService.downloadFile(templateUrl);
            }
        });
    
    /**
     * 获取模板(带缓存)
     */
    public byte[] getTemplate(String templateUrl) {
        try {
            return templateCache.get(templateUrl);
        } catch (ExecutionException e) {
            throw new BusinessException("加载模板失败", e);
        }
    }
}
```

### 5.2 字体缓存

```java
@Component
public class FontCache {
    
    private final Map<String, PDFont> fontCache = new ConcurrentHashMap<>();
    
    /**
     * 加载字体(带缓存)
     */
    public PDFont getFont(PDDocument document, String fontFamily) throws Exception {
        return fontCache.computeIfAbsent(fontFamily, key -> {
            try {
                InputStream fontStream = getClass()
                    .getResourceAsStream("/fonts/" + fontFamily + ".ttf");
                return PDType0Font.load(document, fontStream);
            } catch (IOException e) {
                throw new RuntimeException("加载字体失败:" + fontFamily, e);
            }
        });
    }
}
```

### 5.3 异步生成

```java
@Service
@RequiredArgsConstructor
public class AsyncPdfGenerateService {
    
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(
        10, 20, 60L, TimeUnit.SECONDS,
        new LinkedBlockingQueue<>(1000),
        new ThreadFactoryBuilder().setNameFormat("pdf-gen-%d").build(),
        new ThreadPoolExecutor.CallerRunsPolicy()
    );
    
    /**
     * 异步生成PDF
     */
    public CompletableFuture<String> generatePdfAsync(String templateCode, 
                                                      Map<String, Object> data) {
        return CompletableFuture.supplyAsync(() -> {
            return pdfOverlayService.generatePdf(templateCode, data);
        }, executor);
    }
}
```

---

## 六、常见问题

### 6.1 中文乱码

**问题**: 使用默认字体显示中文为乱码或方框

**解决**:
```java
// 必须使用支持中文的TrueType字体
InputStream fontStream = getClass().getResourceAsStream("/fonts/simsun.ttf");
PDFont font = PDType0Font.load(document, fontStream);
```

**字体推荐**:
- 宋体: `simsun.ttf`
- 黑体: `simhei.ttf`
- 微软雅黑: `msyh.ttf`

### 6.2 坐标系问题

**问题**: 叠加位置与预期不符

**原因**: PDF坐标系原点在左下角,Y轴向上

**解决**:
```java
// 从左上角计算的Y坐标需要转换
float pdfY = page.getMediaBox().getHeight() - uiY - elementHeight;
```

### 6.3 内存溢出

**问题**: 生成大量PDF时内存溢出

**解决**:
1. 及时关闭PDDocument
2. 使用PDFBox的`PDDocument.save(OutputStream)`直接写入流
3. 限制并发生成数量
4. 增大JVM堆内存

```java
// 正确的资源管理
try (PDDocument document = PDDocument.load(templateBytes);
     ByteArrayOutputStream output = new ByteArrayOutputStream()) {
    
    // 处理...
    document.save(output);
    
    // document会自动关闭
}
```

---

## 七、监控和优化

### 7.1 核心监控指标

| 指标类别 | 指标名称 | 说明 | 阈值 |
|---------|---------|------|------|
| 性能指标 | PDF生成时间 | 单个PDF生成耗时 | <3s |
| 性能指标 | 并发生成数 | 同时生成的PDF数量 | <20 |
| 资源指标 | 内存使用 | JVM堆内存使用率 | <80% |
| 业务指标 | 生成成功率 | PDF生成成功比例 | >99% |

### 7.2 性能测试结果

| 场景 | 元素数量 | 生成时间 | 内存占用 |
|------|---------|---------|---------|
| 简单合同 | 10个文本 | 500ms | 30MB |
| 复杂合同 | 20个文本+5张图片 | 1.5s | 50MB |
| 带表格 | 50行表格 | 2.5s | 80MB |

---

## 八、经验总结

### 8.1 最佳实践

1. **模板设计**
   - 使用Adobe Acrobat设计模板,标注坐标
   - 预留足够的空间容纳动态内容
   - 使用标准字体和大小

2. **坐标管理**
   - 建立坐标配置表,不要硬编码
   - 提供可视化标注工具
   - 支持坐标批量调整

3. **字体管理**
   - 将常用字体打包到项目中
   - 使用字体缓存避免重复加载
   - 提供字体降级方案

4. **性能优化**
   - 模板文件缓存
   - 异步生成
   - 限流控制

### 8.2 注意事项

1. **资源释放**
   - PDDocument必须关闭
   - InputStream及时关闭
   - 大文件使用流式处理

2. **并发控制**
   - 限制并发生成数量
   - 使用线程池管理
   - 监控资源使用

3. **异常处理**
   - 捕获并记录详细异常信息
   - 生成失败时保存原始数据
   - 提供重试机制

---

> 作者:袁剑
> GitHub: https://github.com/gOODiDEA2002/lark-parent
> 博客:https://www.cnblogs.com/goodidea
> 
> 本文基于实际项目经验总结,代码已脱敏处理。
> 如有问题欢迎交流讨论!

