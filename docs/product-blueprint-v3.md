# **AI Procurement Intelligence Platform｜完整开发建议 V3.0**

**面向马来西亚中小型餐饮企业的 Agentic AI 采购账单核对与成本智能分析平台**

V3.0 将完整保留 V2.0 的三单核对、供应商价格监控、跨分店价格比较及潜在成本节省分析，并正式加入三个核心 AI Agents，形成一个从单据理解、财务核查到采购成本优化的完整业务闭环。

AGENT 01

**Document Agent**

Understand Documents

理解数据

AGENT 02

**Audit Agent**

Protect Finance

保护资金

AGENT 03

**Intelligence Agent**

Optimize Costs

优化成本

**核心开发理念：AI 理解单据、代码精确计算、Agent 主动调查、数据辅助决策、人类最终确认。**

# **1. Product Overview（产品概述）**

## **1.1 产品定位**

| 项目           | 定义                                                             |
| ------------ | -------------------------------------------------------------- |
| Product      | Agentic AI Procurement Intelligence Platform                   |
| 中文定位         | 智能采购核查与成本分析平台                                                  |
| 目标市场         | Malaysian F&B SMEs                                             |
| Hackathon 方向 | SMEs Digital Transformation                                    |
| 产品形式         | Web-based B2B SaaS                                             |
| 首选客户         | 拥有3–30家分店的餐饮品牌                                                 |
| 购买者          | 餐饮企业老板、财务负责人                                                   |
| 使用者          | 财务人员、采购人员、总部管理人员                                               |
| 核心技术         | Multi-Agent AI、OCR、LLM Tool Calling、Rule Engine、Data Analytics |
| 商业模式         | 月度或年度订阅                                                        |
| 核心价值         | 减少财务损失、降低人工成本、优化采购成本                                           |

## **1.2 Product Vision（产品愿景）**

让没有完整 ERP 系统的马来西亚中小型餐饮企业，也能够拥有智能化的采购核查与成本分析能力。

不需要企业更换现有采购软件、会计软件或供应商合作流程，只需要上传已有采购单据，系统便能够协助企业识别风险、调查异常及制定采购优化建议。

## **1.3 Product Tagline**

# **Pay Correctly. Purchase Smarter.**

正确付款，智慧采购。

# **2. Problem Statement（问题定义）**

你的产品主要解决六个商业问题。

| Problem                   | 现有痛点               | 解决方案               |
| ------------------------- | ------------------ | ------------------ |
| Manual Reconciliation     | 人工逐张核对采购单据，耗时且容易出错 | Document Agent     |
| Unstructured Documents    | 不同格式、语言、商品名称及包装单位  | Document Agent     |
| Financial Leakage         | 数量不符、错误收费及额外商品收费   | Audit Agent        |
| Duplicate Invoices        | 重复提交发票可能导致重复付款     | Audit Agent        |
| Lack of Price Visibility  | 无法及时发现供应商采购价格上涨    | Intelligence Agent |
| Branch Cost Inconsistency | 不同分店采购相同商品却支付不同价格  | Intelligence Agent |

这些问题可以进一步归纳为三个核心商业问题：

**Am I paying the correct amount?**

我有没有付错钱？

**Am I paying more than before?**

我的采购成本是不是越来越高？

**Am I paying more than my other branches?**

为什么我的不同分店购买同样的商品，却需要支付不同价格？

这三个问题应贯穿整个网站设计、Agent 开发及 Hackathon Pitching。

# **3. Competitive Advantage（竞争优势）**

## **3.1 与 SAP 的区别**

| 对比维度               | SAP S/4HANA    | 你的产品             |
| ------------------ | -------------- | ---------------- |
| 产品定位               | 综合企业资源管理系统     | 独立采购核查与成本分析平台    |
| 数据来源               | 系统内创建、录入或集成导入  | 上传现有 PDF、照片及纸质单据 |
| 数据处理               | 主要基于结构化业务数据    | AI 辅助理解非结构化数据    |
| 采购管理               | 完整采购业务流程       | 不要求改变原有采购流程      |
| Three-Way Matching | 支持             | 支持               |
| AI Agent           | 可通过相关产品及扩展实现   | 作为产品核心工作流程       |
| 库存管理               | 支持             | 不涉及              |
| 财务过账               | 支持             | 不涉及              |
| 采购价格分析             | 支持相关分析功能       | 专注中小型餐饮企业使用场景    |
| 目标客户               | 具有系统化企业管理需求的客户 | 马来西亚中小型餐饮企业      |
| 产品部署               | 需要相应业务配置及集成    | 轻量化独立工作台         |

你的产品不是要取代 SAP，而是成为：

**AI Verification & Intelligence Layer（AI 智能核查与分析层）。**

未来甚至可以与 SAP、SQL Accounting、AutoCount 或其他会计系统集成。

## **3.2 与普通 AI Chatbot 的区别**

| 普通 AI Chatbot | 你的平台             |
| ------------- | ---------------- |
| 临时上传单据        | 持续保存采购记录         |
| 用户需要主动提问      | Agent 根据业务事件主动执行 |
| AI 可能直接计算金额   | 独立规则引擎精确计算       |
| 每次重新理解商品      | 重复使用已确认商品映射      |
| 单次问答          | 持续跟踪异常处理状态       |
| 缺乏专门业务流程      | 完整财务复核及证据追踪      |
| 临时分析          | 历史价格及跨分店分析       |

## **3.3 五大差异化卖点**

- **Zero ERP Migration：** 无须替换企业现有业务系统。
- **Malaysia Localization：** 支持中、英、马来文商品名称及本地采购单据。
- **Agentic Investigation：** 不只发现异常，还能调用工具调查异常。
- **Explainable Financial Results：** 每个差额都有原始单据、计算依据及人工确认记录。
- **Actionable Cost Intelligence：** 不只展示图表，还提供采购谈判及成本优化建议。

这些属于产品设计上的差异化方向，并不代表市面上没有竞争产品具备类似功能。正式商业化前仍需要进一步进行竞品及市场调查。

# **4. Overall Product Architecture（完整产品架构）**

**Restaurant Owner / Finance / Procurement**

**Web Application**

Upload · Dashboard · Review · Reports

**Agent Orchestrator**

任务协调、工具权限、状态管理

**Document Agent**

Classification

Extraction

Product Matching

Validation

**Audit Agent**

Reconciliation

Investigation

Duplicate Check

Dispute Report

**Intelligence Agent**

Price Monitoring

Branch Comparison

Cost Optimization

Negotiation

### **Shared Tool Layer**

PDF Reader / OCR

Product Matching Engine

Three-Way Matching Engine

Database Query Tools

Price Analytics Engine

Report & Email Generator

**Central Database**

采购及历史价格记录

**Private File Storage**

原始单据及财务证据

**Human Approval & Action**

财务确认 · 供应商沟通 · 采购决策

三个 Agent 共用同一个数据库、业务规则引擎及工具层，不需要分别开发三套独立系统，也不需要使用三个不同的 AI 模型。

中央 Orchestrator 可以采用普通程序进行任务协调，不必额外创建第四个 AI Agent。

# **5. Agent 01 — Document Agent**

# **Understand Documents**

理解、整理及验证采购数据

## **5.1 核心目标**

将不同格式、不同语言及不同供应商提供的非结构化单据，转化成可以进行财务核对及采购分析的标准化数据。

## **5.2 支持的单据**

| Document           | 主要内容              |
| ------------------ | ----------------- |
| Purchase Order（PO） | 采购订单、订购数量、约定单价    |
| Delivery Order（DO） | 送货记录、实际签收数量       |
| Supplier Invoice   | 开票数量、开票单价、税费及应付金额 |

首版支持 PDF、JPG、JPEG、PNG。

后续可以增加 Excel、邮件附件、Credit Note 及其他采购文件。

## **5.3 Agent Workflow**

1

**Document Upload**

用户上传采购文件

2

**Document Classification**

判断属于 PO、DO 或 Invoice

3

**Reading Strategy Selection**

选择 PDF 文字提取、OCR 或视觉模型

4

**Structured Data Extraction**

按照统一 JSON Schema 提取数据

5

**Document Association**

寻找同一笔采购的相关单据

6

**Product & Unit Normalization**

匹配商品名称、规格及计价单位

7

**Validation & Human Review**

检查缺失信息并请求必要的人工确认

**输出：Validated Procurement Data**

## **5.4 Agent Tools（可调用工具）**

| Tool                        | 功能         |
| --------------------------- | ---------- |
| `classify_document()`       | 判断单据类型     |
| `read_pdf_text()`           | 提取 PDF 文字层 |
| `perform_ocr()`             | 识别扫描单据     |
| `extract_document_fields()` | 提取结构化字段    |
| `find_related_documents()`  | 查找相关采购记录   |
| `lookup_product_mapping()`  | 查询已确认商品映射  |
| `suggest_product_match()`   | 提出商品匹配建议   |
| `normalize_units()`         | 执行已确认的单位转换 |
| `validate_document()`       | 验证字段完整性    |
| `request_human_review()`    | 请求人工确认     |

这些是建议实现的内部工具函数名称，不是已经存在的第三方 API。

## **5.5 Multilingual Product Matching**

马来西亚本地化是这个 Agent 的重要特色。

示例：不同语言及包装单位

Purchase Order

**Cooking Oil 5L**

2 Cartons

Delivery Order

**Minyak Masak 5L**

24 BTL

Supplier Invoice

**食用油 5L**

24 Bottles

**Document Agent Result**

Suggested Standard Product

**Cooking Oil — 5L**

Suggested Conversion

1 CTN = 12 BTL

等待人工确认

匹配时优先使用供应商商品编码及已确认映射，然后才使用 AI 语义匹配。

系统不能因为名称相似，就自动认定不同品牌、不同容量或不同包装数量的商品相同。

## **5.6 Agent 的自主决策能力**

Document Agent 需要具有以下判断能力：

| 情况         | Agent 行为       |
| ---------- | -------------- |
| PDF 有可提取文字 | 优先读取文字层        |
| PDF 为扫描版   | 调用 OCR 或视觉模型   |
| 商品名称无法直接匹配 | 查询历史映射，再提出候选配对 |
| 单位无法转换     | 请求用户提供包装换算关系   |
| 三张单据编号不一致  | 查询关联记录或请求人工确认  |
| 金额字段不完整    | 标记缺失字段         |
| 文件内容模糊     | 请求重新上传或修正      |
| 数据满足验证条件   | 移交 Audit Agent |

这才是 Agent 与单纯 OCR Function 的主要区别：它可以根据处理结果决定下一步调用哪个工具。

# **6. Agent 02 — Audit Agent**

# **Protect Finance**

识别、调查及协助解决财务异常

## **6.1 核心目标**

帮助企业识别潜在错误收费、数量差异、单价差异及重复发票，并主动调查相关采购记录，提供可追溯的证据与处理建议。

## **6.2 核心功能**

| Feature                      | 功能          |
| ---------------------------- | ----------- |
| Three-Way Matching           | 三单匹配        |
| Quantity Discrepancy         | 数量差异检测      |
| Price Discrepancy            | 单价差异检测      |
| Unauthorized Items           | 未经授权商品检测    |
| Duplicate Invoice Detection  | 重复发票检测      |
| Calculation Verification     | 金额计算校验      |
| Evidence Investigation       | 原始单据及历史证据调查 |
| Dispute Resolution           | 账单争议处理建议    |
| Supplier Communication Draft | 生成供应商沟通草稿   |

## **6.3 Three-Way Matching Engine**

这是 Audit Agent 调用的核心业务工具。

| 异常                        | 判断逻辑          |
| ------------------------- | ------------- |
| Overbilling Quantity      | 开票数量超过已签收数量   |
| Unauthorized Quantity     | 开票或收货超过采购授权数量 |
| Price Overcharge          | 开票单价高于约定单价    |
| Extra Items               | 发票出现未匹配的商品    |
| Missing Delivery Evidence | 缺少可靠的签收证据     |
| Incorrect Calculation     | 发票行金额或总金额不符   |
| Duplicate Invoice         | 发现重复文件或发票记录   |
| Insufficient Information  | 缺少必要核对资料      |

### **交互式三单核对示例**

**Audit Agent — Reconciliation Simulator**

可调整以下数据测试金额核对逻辑。

PO Quantity

DO Quantity

Invoice Quantity

PO Unit Price (RM)

Invoice Unit Price (RM)

参考应付行金额

# **RM720.00**

实际开票行金额

# **RM900.00**

数量收费差异

**RM90.00**

已授权开票数量的单价差异

**RM90.00**

净账单差额

# **RM180.00**

发现潜在异常收费

简化样例：假设采购授权有效、没有先前开票记录，且币种、单位及计价口径一致，不含税费及折扣。重置示例

正式系统必须分别保留数量及价格异常，不得因为某项价格较低而自动忽略其他未经授权的收费。

## **6.4 Autonomous Investigation（自主调查）**

普通规则引擎只能发现 RM180 的差额，但 Audit Agent 可以继续调查。

**Audit Agent Investigation**

模拟执行记录 · INV-1001

1. **Run Three-Way Matching**

   发现 RM180 待核实差额。
2. **Search Related Delivery Records**

   检查是否还有其他关联送货单或分批交货记录。
3. **Check Purchase Agreement**

   检查采购约定价格及是否存在已批准的价格调整。
4. **Check Duplicate Invoice History**

   检查相同供应商是否已经提交过此发票。
5. **Collect Supporting Evidence**

   整理三张原始单据的字段及计算依据。
6. **Generate Recommendation**

   建议财务核实剩余两箱商品及最新采购价格。

Potential Overbilling

# **RM180.00**

Awaiting Human Review

Agent 不能因为数据库内没有其他 DO，就断定供应商没有完成交货。它只能报告目前系统内找到的证据及仍然缺失的信息。

## **6.5 Duplicate Invoice Detection**

建议采用两个检测层级。

| 检测类型                | 检测依据                    |
| ------------------- | ----------------------- |
| Exact Duplicate     | 文件 Hash、供应商及发票号码        |
| Potential Duplicate | 日期、商品组合、金额、采购引用及文件内容相似度 |

如果发现疑似重复发票，Agent 会进一步查找历史记录、展示两张单据的区别，并让财务确认是否属于重复提交、修订发票或不同交易。

在没有连接付款系统的情况下，只能检测潜在重复发票风险，不能声称已经发生重复付款。

## **6.6 Dispute Resolution（账单争议处理）**

Audit Agent 确认存在需要处理的差异后，可以自动生成：

| 输出                    | 内容           |
| --------------------- | ------------ |
| Discrepancy Report    | 异常类型及金额      |
| Evidence Package      | 原始单据页码、相关字段  |
| Investigation Summary | 已调查的记录及可能原因  |
| Recommended Actions   | 下一步处理建议      |
| Supplier Email Draft  | 联系供应商的英文邮件草稿 |
| Review Status         | 当前处理进度       |

**Generated Supplier Email**

Subject: Invoice Discrepancy — INV-1001

Dear Supplier,

During our verification of Invoice INV-1001 against PO-1001 and DO-1001, we identified a quantity discrepancy of two cartons and a unit price difference of RM5.

The total amount requiring clarification is RM180.

Kindly verify the delivered quantity and agreed unit price, and provide a revised invoice or credit note if necessary.

Thank you.

由 Audit Agent 生成草稿，发送前必须由财务人员确认。

## **6.7 Agent Tools**

| Tool                           | 功能       |
| ------------------------------ | -------- |
| `run_three_way_matching()`     | 调用规则引擎   |
| `calculate_discrepancy()`      | 计算差额     |
| `check_duplicate_invoice()`    | 检查重复发票   |
| `search_delivery_records()`    | 查找关联送货记录 |
| `search_purchase_history()`    | 查询历史采购   |
| `retrieve_document_evidence()` | 获取原始单据证据 |
| `generate_audit_report()`      | 生成核查报告   |
| `draft_supplier_email()`       | 生成沟通草稿   |
| `request_finance_approval()`   | 提交人工复核   |

# **7. Agent 03 — Intelligence Agent**

# **Optimize Costs**

主动发现采购成本异常及优化机会

## **7.1 核心目标**

利用企业累积的采购数据，主动分析供应商价格趋势、不同分店的采购价格、潜在成本节省金额，并为老板提供可执行的采购决策建议。

这是让你的产品从 Financial Verification 扩展至 Procurement Intelligence 的关键 Agent。

## **7.2 核心功能**

| Feature                         | 功能       |
| ------------------------------- | -------- |
| Supplier Price Monitoring       | 供应商价格监控  |
| Historical Price Analysis       | 历史价格趋势分析 |
| Price Anomaly Detection         | 潜在价格异常检测 |
| Multi-Branch Price Comparison   | 跨分店价格比较  |
| Cost Impact Analysis            | 采购成本影响分析 |
| Potential Cost Saving           | 潜在成本节省分析 |
| Supplier Negotiation Assistance | 供应商谈判建议  |
| Management Report               | 自动生成管理报告 |

## **7.3 Supplier Price Monitoring（供应商价格监控）**

每当财务完成新一笔采购复核后，Intelligence Agent 自动检查该商品的历史价格。

**Cooking Oil 5L**

Supplier A · Historical Price Monitoring

Baseline Price

# **RM40**

Latest Price

# **RM48**

Price Change

# **+20%**

RM39RM42RM45RM48RM51JulAugSepOctNovDec

**Intelligence Agent Analysis**

该商品采购单价在六个月的观察期间内上涨20%，且近期价格持续上升。建议检查价格调整通知及最新供应商采购协议。

假设每月采购100箱

每月额外采购成本

# **RM800**

年化成本增加

# **RM9,600**

虚构演示数据，年化估算假设价格和采购量维持不变。

### **实际开发逻辑**

价格变动百分比：

\\[ \text{Price Change}=\frac{P\_{new}-P\_{base}}{P\_{base}}\times100\\% \\]

每月成本影响：

\\[ \text{Cost Impact}=(P\_{new}-P\_{base})\times Q \\]

其中，基准价格必须明确，例如上一次已确认采购价格、指定月份价格或过去30天的加权平均采购价格。

首版不需要复杂的 Machine Learning Model，可以使用可配置阈值及规则计算。

**Price Alert Settings**

交互式价格预警规则示例

价格上涨预警阈值

# **10%**

5%

15%

30%

**Cooking Oil**

累计涨幅 +20%

Alert

**Chicken Breast**

累计涨幅 +12%

Alert

**Rice**

累计涨幅 +6%

Below threshold

**Sugar**

累计涨幅 +2%

Below threshold

规则引擎负责判断是否超过阈值，Intelligence Agent 负责进一步调查价格变化、查询历史记录及提出建议。

## **7.4 Multi-Branch Price Comparison（跨分店采购价格比较）**

这是你针对连锁餐饮企业的重点差异化功能。

**Branch Price Comparison**

Cooking Oil 5L · Supplier A · 相同计价单位

Sri Petaling

**RM40.00**

OUG

**RM42.00**

Cheras

**RM45.00**

Puchong

**RM41.00**

Subang

**RM48.00**

Unit Price Difference

# **RM8**

Price Variation

# **20%**

**Intelligence Agent Recommendation**

Subang 分店采购单价比 Sri Petaling 高20%。建议检查两家分店的采购数量、合同条件、折扣及运输费用。如果交易条件相同，可以尝试与供应商协商集团统一价格。

Agent 需要确认比较条件，包括供应商、商品品牌及规格、包装单位、币种、税费、折扣、采购期间及交货条件。

如果缺少关键比较条件，系统应标记为 **Potential Cost Anomaly**，而不是直接判定为 Overbilling。

## **7.5 Potential Cost Saving Analysis（潜在成本节省分析）**

系统不仅展示价格差异，还需要将差异转化成老板能够理解的商业金额。

**Cost Optimization Simulator**

五家分店的虚构月度采购数据目标协商价格（RM / 箱）

| Branch       | Price | Qty | Savings |
| ------------ | ----- | --- | ------- |
| Sri Petaling | RM40  | 150 | RM0     |
| OUG          | RM42  | 100 | RM200   |
| Cheras       | RM45  | 120 | RM600   |
| Puchong      | RM41  | 80  | RM80    |
| Subang       | RM48  | 100 | RM800   |

集团月采购量

# **550箱**

当前加权平均单价

# **RM43.05**

Potential Monthly Savings

# **RM1,680**

Potential Annual Savings

# **RM20,160**

假设高于目标价格的分店成功降价，其他分店维持原价，采购量保持不变。实际节省仍取决于供应商报价及交易条件。

按照默认示例，如果集团成功将高于 RM40 的采购价格降低至 RM40，每个月可能节省 RM1,680，每年可能节省 RM20,160。

## **7.6 Supplier Negotiation Assistance（供应商谈判辅助）**

这个功能不需要额外建立第四个 Agent，直接整合至 Intelligence Agent。

**AI Negotiation Brief**

Supplier A · Cooking Oil 5L

| 项目       | 数据       |
| -------- | -------- |
| 集团每月采购量  | 550箱     |
| 当前月采购成本  | RM23,680 |
| 当前加权平均单价 | RM43.05  |
| 建议谈判参考价格 | RM40     |
| 潜在年度节省   | RM20,160 |

**Recommended Strategy**

以集团五家分店的总采购量作为谈判基础，参考集团内部已确认的最低价格，申请统一采购报价及批量采购折扣。

**Suggested Negotiation Message**

Our five branches collectively purchase approximately 550 cartons of cooking oil per month. We would like to explore a consolidated purchasing agreement and discuss a standardized unit price of RM40, subject to the agreed delivery and payment terms.

Agent 只准备谈判方案，不自动接受报价、承诺采购量或签订合同。

## **7.7 Intelligence Agent 主动触发机制**

| Trigger    | 自动执行任务        |
| ---------- | ------------- |
| 新采购记录完成复核  | 检查价格变化及跨分店差异  |
| 价格上涨超过阈值   | 调查历史价格并生成预警   |
| 新增分店采购记录   | 检查集团内部价格差异    |
| 用户选择生成谈判方案 | 查询采购量、价格及历史报价 |
| 每周或每月管理报告  | 汇总主要成本异常及建议   |

首版实现事件触发即可。定期自动报告属于后续可以增加的后台任务。

## **7.8 Agent Tools**

| Tool                           | 功能        |
| ------------------------------ | --------- |
| `get_verified_price_history()` | 获取已确认历史价格 |
| `calculate_price_change()`     | 计算价格涨跌幅   |
| `compare_branch_prices()`      | 比较不同分店价格  |
| `get_purchase_volume()`        | 查询采购数量    |
| `calculate_cost_impact()`      | 计算价格变化影响  |
| `estimate_cost_savings()`      | 估算潜在成本节省  |
| `generate_negotiation_brief()` | 生成采购谈判方案  |
| `generate_management_report()` | 生成管理报告    |
| `create_price_alert()`         | 建立采购价格预警  |

# **8. Multi-Agent Collaboration（多代理协作机制）**

三个 Agent 不应该彼此独立工作，而应该组成完整的采购处理链。

## **8.1 End-to-End Workflow**

**Upload Procurement Documents**

**01 — Document Agent**

识别单据 → 提取字段 → 查找采购关联 → 商品及单位匹配 → 数据验证

Output: Validated Document Data

**Human Validation Gate**

确认不确定字段及商品映射

**02 — Audit Agent**

执行三单核对 → 检查重复发票 → 调查异常 → 生成证据及处理建议

Output: Audit Findings & Recommendations

**Finance Approval Gate**

财务确认交易数据及异常处理结论

**Verified Procurement Database**

**03 — Intelligence Agent**

分析历史价格 → 比较分店 → 计算成本影响 → 生成谈判及优化建议

Output: Procurement Intelligence & Action Plan

**Dashboard, Reports & Recommended Actions**

## **8.2 Agent Handoff（任务交接）**

| Agent              | Input   | Output           | 下一个环节              |
| ------------------ | ------- | ---------------- | ------------------ |
| Document Agent     | 原始采购单据  | 标准化字段、证据、待确认项目   | 人工验证 / Audit Agent |
| Audit Agent        | 已验证单据数据 | 异常报告、调查结果、处理建议   | 财务人员               |
| Intelligence Agent | 已确认采购记录 | 价格预警、分店比较、成本优化建议 | 老板及采购负责人           |

重要的是，Intelligence Agent 只能将已确认且具备比较条件的采购数据纳入正式价格分析。

例如，一张单价 RM48 的发票仍然存在争议时，不应直接将 RM48 当作已经认可的正常采购价格。

## **8.3 Agent Task Status（代理任务状态）**

| Status            | 含义          |
| ----------------- | ----------- |
| Pending           | 等待执行        |
| Running           | 正在调用工具或处理资料 |
| Awaiting Input    | 缺少必要信息      |
| Awaiting Approval | 等待人工确认      |
| Completed         | 已完成任务       |
| Failed            | 工具或处理任务失败   |
| Cancelled         | 任务已取消       |

Agent 执行失败时，已经成功提取的数据及财务核对记录应当继续保留，而不是让用户必须重新上传所有单据。

## **8.4 Agent Decision Boundaries（代理权限边界）**

| 行为           | 是否允许自动执行 |
| ------------ | -------- |
| 读取授权范围内的采购单据 | 允许       |
| 查询企业历史采购数据   | 允许       |
| 调用金额计算工具     | 允许       |
| 创建价格异常预警     | 允许       |
| 生成调查报告       | 允许       |
| 建议商品映射       | 允许       |
| 确认不明确的商品映射   | 需要人工批准   |
| 修改已确认财务数据    | 需要人工批准   |
| 发送供应商邮件      | 需要人工批准   |
| 批准付款         | 不允许      |
| 接受供应商报价或签订合同 | 不允许      |

首版建议使用 **Bounded Autonomy（有边界的自主执行）**，而不是赋予 Agent 无限制的数据库写入能力或财务操作权限。

# **9. Website UI/UX Design（网站界面设计）**

V3.0 的网站应采用专业的 SaaS Dashboard，并增加 AI Agent Workspace，让用户能够了解每个 Agent 正在执行什么任务。

## **9.1 Website Navigation**

**Procurement Intelligence**

Enterprise Workspace

OVERVIEW

&#x20;Dashboard

AI AGENTS

&#x20;Agent Activity Centre

&#x20;Document Agent

&#x20;Audit Agent

&#x20;Intelligence Agent

PROCUREMENT WORKSPACE

&#x20;Upload Documents

&#x20;Reconciliation

&#x20;Discrepancy Centre

&#x20;Document History

COST INTELLIGENCE

&#x20;Supplier Price Monitoring

&#x20;Branch Comparison

&#x20;Cost Saving Analysis

&#x20;Negotiation Centre

MANAGEMENT

&#x20;Suppliers

&#x20;Product Mapping

&#x20;Reports

&#x20;Settings

这些是完整产品的导航规划。Hackathon 首版可以将部分功能合并在同一个页面，不需要为每个功能都开发独立页面。

## **9.2 Main Dashboard**

# **Procurement Overview**

December 2026 · All Branches

V3.0 Dashboard 界面原型 · 虚构数据

Total Procurement

# **RM85,420**

Detected Discrepancies

# **RM2,380**

Prevented Overpayment

# **RM1,520**

Potential Monthly Savings

# **RM1,680**

Invoices Processed

# **248**

Pending Review

# **12**

**Procurement Expenditure**

RM0RM25KRM50KRM75KRM100KJulAugSepOctNovDec

**AI Agent Activity**

**Document Agent**

Processed 9 documents

**Audit Agent**

3 discrepancies awaiting review

**Intelligence Agent**

2 new cost optimization opportunities

**Recent Alerts**

**Invoice discrepancy**

Audit Agent · Supplier A

**RM180**

**Cooking Oil Price Increase**

Intelligence Agent

**+20%**

**Branch Price Inconsistency**

Subang vs Sri Petaling

**RM8/unit**

## **9.3 Agent Activity Centre**

这是 V3.0 相比 V2.0 最重要的新增页面之一。

用户可以查看 Agent 的任务状态、实际调用的工具、找到的证据及需要确认的操作。

## **Agent Activity Centre**

模拟任务记录，Intelligence Agent 使用已确认历史数据。All Agents

Document Agent · 10:30:01

classify_document()

3 documents classified

Completed

Document Agent · 10:30:04

extract_document_fields()

18 line items extracted

Completed

Document Agent · 10:30:06

suggest_product_match()

1 product mapping requires approval

Awaiting Review

Audit Agent · 10:31:02

run_three_way_matching()

RM180 potential discrepancy identified

Completed

Audit Agent · 10:31:04

search_delivery_records()

No additional related DO found

Completed

Audit Agent · 10:31:07

generate_audit_report()

Financial approval required

Awaiting Review

Intelligence Agent · 10:31:10

compare_branch_prices()

RM8 unit price variation in verified history

Completed

Intelligence Agent · 10:31:12

estimate_cost_savings()

RM20,160 potential annual savings

Completed

这里应展示可验证的执行日志和简洁的任务说明，而不是展示模型内部的思考过程。

## **9.4 Document Upload Workspace**

## **New Procurement Reconciliation**

页面设计原型

Branch

Subang



Supplier

Supplier A



**Upload Procurement Documents**

PO · Signed DO · Supplier InvoicePDF, JPG, PNG

**PO-1001.pdf**

Purchase Order

**DO-1001.jpg**

Delivery Order

**INV-1001.pdf**

Supplier Invoice

&#x20;**Start Document Agent**

Hackathon 首版建议允许用户明确指定 PO、DO 和 Invoice，自动识别文件类型作为辅助功能。混合批量上传及多笔采购自动分类可以在核心流程稳定后开发。

## **9.5 Financial Review Workspace**

**Reconciliation #REC-0001**

Supplier A · Subang Branch

Review Required

Potential Overbilling

## **RM180.00**

| Product     | PO Qty | DO Qty | INV Qty | Difference |
| ----------- | ------ | ------ | ------- | ---------- |
| Cooking Oil | 20     | 18     | 20      | RM180      |
| Rice        | 10     | 10     | 10      | RM0        |
| Sugar       | 5      | 5      | 5       | RM0        |

**Supporting Evidence**

PO-1001

**20 CTN**

RM40 / CTN

Page 1, Line 3

DO-1001

**18 CTN**

Signed

Page 1, Line 2

INV-1001

**20 CTN**

RM45 / CTN

Page 1, Line 3

**Audit Agent Recommendation**

建议确认是否存在额外送货记录，以及每箱 RM5 的价格调整是否已得到批准。

Finance Review Decision

Pending Review

Confirm Discrepancy

Request More Documents

Partial Delivery

Valid Charge

Resolved with Supplier

模拟选择结果：Pending Review

正式网站中点击 Supporting Evidence，应当打开原始单据对应页，并在具备可靠坐标时高亮相关字段，而不是只显示 AI 重新生成的文字。

## **9.6 首版页面优先级**

| 页面                           | 优先级 |
| ---------------------------- | --- |
| Main Dashboard               | P0  |
| Document Upload & Validation | P0  |
| Reconciliation Workspace     | P0  |
| Agent Activity Centre        | P0  |
| Cost Intelligence（整合价格及分店分析） | P0  |
| Discrepancy History & Export | P0  |
| Negotiation Centre           | P1  |
| Supplier Management          | P1  |
| Product Mapping Management   | P1  |
| Advanced Reports             | P2  |
| Subscription Management      | P2  |

我的建议是比赛版本先开发六个主要页面，再将其他功能整合进这些页面。

# **10. Technical Stack（技术栈）**

保留原本的 React、Node.js 和 TypeScript 技术栈，并加入 Agent Orchestration、Tool Calling 和任务状态管理。

| Layer                 | 推荐技术                                 | 用途                     |
| --------------------- | ------------------------------------ | ---------------------- |
| Frontend              | React + Vite                         | 网站开发                   |
| Language              | TypeScript                           | 前后端统一开发语言              |
| Styling               | Tailwind CSS                         | UI 设计                  |
| Components            | shadcn/ui                            | Dashboard、Dialog、Table |
| Data Visualization    | Recharts                             | 采购分析图表                 |
| Backend               | Node.js + Express                    | API、业务逻辑及 Agent 协调     |
| Database              | PostgreSQL                           | 结构化采购数据                |
| Database Service      | Supabase                             | 数据库、认证及文件储存            |
| Authentication        | Supabase Auth                        | 用户身份验证                 |
| AI Model              | Vision-enabled LLM with Tool Calling | 单据理解及 Agent 决策         |
| Agent Orchestration   | Custom TypeScript Orchestrator       | 三个 Agent 的任务协调         |
| PDF Processing        | PDF.js 或兼容 Node.js 的 PDF 解析库         | 提取及预览 PDF              |
| OCR                   | Tesseract 或云端 OCR                    | 扫描文件识别                 |
| Schema Validation     | Zod                                  | 验证 AI 输出               |
| Financial Calculation | Decimal.js                           | 精确金额计算                 |
| Testing               | Vitest                               | 业务逻辑及 Agent 工具测试       |
| Version Control       | GitHub                               | 团队代码管理                 |
| Development Tool      | ILMUcode                             | 比赛开发及提交记录              |
| Deployment            | Vercel + Node.js 后端托管服务              | 网站上线                   |

具体 AI 模型仍需要根据比赛允许使用的 API、成本及实际识别准确率选择。

## **10.1 是否需要 LangChain 或 LangGraph？**

| 方案                             | 优点                | 缺点             | 推荐程度  |
| ------------------------------ | ----------------- | -------------- | ----- |
| Custom TypeScript Orchestrator | 架构简单、执行可控、容易调试    | 需要自行设计任务状态     | ★★★★★ |
| LangGraph                      | 适合复杂任务图、状态管理及人工确认 | 需要额外学习框架       | ★★★★☆ |
| LangChain.js                   | 提供多种模型及工具集成能力     | 简单项目可能引入不必要复杂度 | ★★★☆☆ |

对于 Hackathon，我建议先采用 **Custom TypeScript Orchestrator + LLM Tool Calling**。

你们只有三个核心 Agent，而且业务流程相对明确，没有必要一开始就开发复杂的开放式 Multi-Agent Communication Framework。

## **10.2 Agent 的实际技术组成**

每个 Agent 由六个部分组成。

**AI Agent**

**System Instructions**

定义职责及权限

**LLM**

理解任务及决定工具

**Tool Registry**

可调用的业务工具

**Task State**

记录当前任务进度

**Business Context**

授权范围内的采购数据

**Guardrails**

限制敏感操作及错误输出

这里的 Business Context 并不意味着需要训练自己的 AI 模型。Agent 可以通过受限的数据库查询工具获取企业历史记录。

## **10.3 Agent 与代码之间的职责划分**

| 任务            | 负责方        |
| ------------- | ---------- |
| 理解非标准单据内容     | AI         |
| 提出商品语义匹配建议    | AI         |
| 判断下一步需要查询什么资料 | Agent      |
| 验证字段格式        | Code       |
| 确定单位换算关系      | 已确认业务规则    |
| 计算账单差额        | Code       |
| 计算采购价格涨幅      | Code       |
| 比较分店采购价格      | Code / SQL |
| 计算潜在节省金额      | Code       |
| 调查异常并解释结果     | Agent      |
| 生成供应商沟通及谈判方案  | Agent      |
| 最终财务确认        | Human      |

**不要使用 LLM 直接计算金额。**

财务计算应使用 Decimal.js、数据库 Decimal 类型或整数最小货币单位，以确保相同的数据及规则可以重复产生一致结果。

# **11. Project Folder Structure（项目目录结构）**

建议采用前后端分离的 Monorepo 结构，方便多个组员同时开发。

**procurement-intelligence/**

&#x20;**frontend/**

src/pages/

src/components/

src/features/documents/

src/features/audit/

src/features/intelligence/

src/features/agents/

src/services/

src/types/

&#x20;**backend/**

&#x20;**src/agents/**

document.agent.ts

audit.agent.ts

intelligence.agent.ts

orchestrator.ts

agent.types.ts

&#x20;**src/tools/**

document.tools.ts

audit.tools.ts

analytics.tools.ts

report.tools.ts

&#x20;**src/engines/**

matching.engine.ts

reconciliation.engine.ts

duplicate.engine.ts

analytics.engine.ts

src/routes/

src/services/

src/schemas/

src/repositories/

src/middleware/

src/config/

tests/

shared/types/

database/migrations/

database/seed/

demo-data/

docs/

&#x20;README.md

&#x20;.env.example

&#x20;.gitignore

把 AI Agents 与 Rule Engines 分开非常重要。

例如，`audit.agent.ts` 应该负责决定需要执行什么核查，而 `reconciliation.engine.ts` 负责进行实际三单匹配及金额计算。这样可以单独测试财务逻辑，即使 AI API 暂时无法使用，规则引擎仍然可以运行。

# **12. Database Design（数据库设计）**

V3.0 需要在原本的采购数据库基础上，增加 Agent 执行记录、工具调用日志及人工审批记录。

## **12.1 Core Business Tables**

| Table                    | 主要用途      | 关键字段                                                                                      |
| ------------------------ | --------- | ----------------------------------------------------------------------------------------- |
| Companies                | 企业资料      | company_id, company_name                                                                  |
| Users                    | 用户及权限     | user_id, company_id, role                                                                 |
| Branches                 | 分店资料      | branch_id, company_id, branch_name                                                        |
| Suppliers                | 供应商资料     | supplier_id, company_id, supplier_name                                                    |
| Products                 | 标准商品      | product_id, company_id, name, specification, base_unit                                    |
| Product_Mappings         | 商品别名及单位换算 | supplier_id, product_id, alias, conversion_factor                                         |
| Documents                | 上传单据      | document_id, company_id, branch_id, supplier_id, type, number, date, file_path, file_hash |
| Document_Items           | 单据商品明细    | item_id, document_id, product_id, quantity, unit, unit_price                              |
| Reconciliations          | 三单核对记录    | reconciliation_id, company_id, supplier_id, branch_id, status                             |
| Reconciliation_Documents | 核对记录与单据关联 | reconciliation_id, document_id                                                            |
| Discrepancies            | 异常记录      | discrepancy_id, reconciliation_id, type, amount, status                                   |
| Evidence                 | 原始单据证据    | evidence_id, item_id, source_page, source_text                                            |
| Price_History            | 已确认采购价格   | product_id, supplier_id, branch_id, date, normalized_price, source_item_id                |
| Alerts                   | 异常预警      | alert_id, company_id, alert_type, status                                                  |
| Audit_Logs               | 数据修改记录    | user_id, record_id, old_value, new_value, timestamp                                       |

## **12.2 AI Agent Tables（V3.0 新增）**

| Table            | 主要用途            | 关键字段                                                                      |
| ---------------- | --------------- | ------------------------------------------------------------------------- |
| Agent_Runs       | 记录一次 Agent 工作任务 | run_id, company_id, agent_type, trigger, status, started_at, completed_at |
| Agent_Tool_Calls | 记录工具调用结果        | call_id, run_id, tool_name, input_ref, output_ref, status                 |
| Agent_Findings   | Agent 发现的问题及建议  | finding_id, run_id, finding_type, summary, evidence_ref                   |
| Human_Approvals  | 需要用户确认的操作       | approval_id, run_id, action_type, status, approved_by                     |
| Agent_Errors     | 记录处理失败及异常       | error_id, run_id, error_type, message, retry_count                        |

正式数据库必须明确每个记录所属企业，并通过外键、权限检查及数据库隔离规则确保客户之间的数据不会混合。

## **12.3 Entity Relationship Diagram（逻辑关系图）**

概念性数据关联图，并非最终物理 ERD；省略部分外键、关联表及关系基数。

Price History 可以由已确认的 Document Items 生成数据库 View，不一定需要重复储存。如果选择独立历史价格表，必须有去重及修订机制，避免同一张发票被重复计入价格分析。

# **13. Structured Data & Agent Output（结构化数据设计）**

## **13.1 Document Agent Output**

```
{
  "agent": "document",
  "status": "awaiting_review",
  "documentType": "INVOICE",
  "documentNumber": "INV-1001",
  "supplierName": "Supplier A",
  "branchName": "Subang",
  "currency": "MYR",
  "purchaseOrderReference": "PO-1001",
  "items": [
    {
      "rawProductName": "Minyak Masak 5L",
      "standardProductId": null,
      "quantity": "20",
      "unit": "CTN",
      "unitPrice": "45.00",
      "lineTotal": "900.00",
      "sourcePage": 1,
      "sourceText": "Minyak Masak 5L 20 CTN 45.00 900.00",
      "reviewRequired": true
    }
  ]
}
```

原始识别结果与人工修正结果应该分别保存，不能直接覆盖原始证据。

## **13.2 Audit Agent Output**

```
{
  "agent": "audit",
  "reconciliationId": "REC-0001",
  "status": "awaiting_approval",
  "findings": [
    {
      "type": "QUANTITY_MISMATCH",
      "potentialAmount": "90.00",
      "description": "Invoice exceeds verified receipt by 2 cartons",
      "evidenceIds": ["EV-001", "EV-002"]
    },
    {
      "type": "PRICE_MISMATCH",
      "potentialAmount": "90.00",
      "description": "Invoiced unit price exceeds PO price by RM5",
      "evidenceIds": ["EV-003", "EV-004"]
    }
  ],
  "totalPotentialDifference": "180.00",
  "recommendedAction": "Verify outstanding delivery and agreed pricing",
  "requiresHumanApproval": true
}
```

其中金额字段必须来自规则引擎，不能由 LLM 自行生成或修改。

## **13.3 Intelligence Agent Output**

```
{
  "agent": "intelligence",
  "findingType": "BRANCH_PRICE_VARIATION",
  "productName": "Cooking Oil 5L",
  "supplierName": "Supplier A",
  "lowestUnitPrice": "40.00",
  "highestUnitPrice": "48.00",
  "priceVariationPercentage": "20.00",
  "monthlyPurchaseQuantity": "550",
  "targetUnitPrice": "40.00",
  "estimatedMonthlySaving": "1680.00",
  "estimatedAnnualSaving": "20160.00",
  "recommendation": "Explore a consolidated purchasing agreement",
  "assumptions": [
    "Comparable product and purchasing conditions",
    "Target price is accepted by supplier",
    "Monthly purchase quantity remains unchanged"
  ],
  "requiresHumanApproval": true
}
```

这些 JSON 是建议的接口契约示例。实际开发应为每种输出建立 Zod Schema，并检查引用记录是否存在、属于当前企业以及是否具有访问权限。

# **14. API Design（后端接口设计）**

## **14.1 Procurement APIs**

| Method | Endpoint                          | 功能          |
| ------ | --------------------------------- | ----------- |
| POST   | `/api/reconciliations`            | 上传单据并建立核对记录 |
| GET    | `/api/reconciliations`            | 查询历史记录      |
| GET    | `/api/reconciliations/:id`        | 获取核对详情      |
| PATCH  | `/api/reconciliations/:id`        | 修正提取字段及商品映射 |
| POST   | `/api/reconciliations/:id/review` | 保存财务复核结果    |
| GET    | `/api/reconciliations/:id/export` | 导出差异报告      |
| GET    | `/api/documents/:id/evidence`     | 获取原始证据      |

## **14.2 Agent APIs**

| Method | Endpoint                       | 功能                    |
| ------ | ------------------------------ | --------------------- |
| POST   | `/api/agents/document/run`     | 启动 Document Agent     |
| POST   | `/api/agents/audit/run`        | 启动 Audit Agent        |
| POST   | `/api/agents/intelligence/run` | 启动 Intelligence Agent |
| GET    | `/api/agents/runs`             | 查询 Agent 执行历史         |
| GET    | `/api/agents/runs/:id`         | 查看任务状态及工具调用           |
| POST   | `/api/agents/runs/:id/retry`   | 重试失败任务                |
| POST   | `/api/approvals/:id/approve`   | 批准待确认操作               |
| POST   | `/api/approvals/:id/reject`    | 拒绝待确认操作               |

## **14.3 Analytics APIs**

| Method | Endpoint                           | 功能             |
| ------ | ---------------------------------- | -------------- |
| GET    | `/api/analytics/dashboard`         | Dashboard 汇总数据 |
| GET    | `/api/analytics/price-trends`      | 供应商历史价格        |
| GET    | `/api/analytics/branch-comparison` | 分店价格比较         |
| GET    | `/api/analytics/cost-savings`      | 潜在成本节省         |
| POST   | `/api/analytics/negotiation-brief` | 生成采购谈判建议       |
| GET    | `/api/alerts`                      | 查询异常预警         |

建议启动 Agent 任务后返回 `runId`，前端通过查询任务状态更新界面。对于较长的文件识别任务，正式部署时可使用持久化任务队列及 Worker，避免 HTTP 请求超时或服务器重启后丢失任务。

Hackathon 首版可以采用较简单的任务执行机制，但仍应记录每次运行状态，并避免重复执行产生重复采购记录。

# **15. User Roles & Permissions（用户角色与权限）**

| 功能                    | Owner/Admin | Finance Officer | Procurement Officer |
| --------------------- | ----------- | --------------- | ------------------- |
| 查看 Dashboard          | ✓           | ✓               | ✓                   |
| 上传采购单据                | ✓           | ✓               | ✓                   |
| 启动 Document Agent     | ✓           | ✓               | ✓                   |
| 修正 AI 识别数据            | ✓           | ✓               | ✓                   |
| 启动 Audit Agent        | ✓           | ✓               | ✓                   |
| 确认财务异常                | ✓           | ✓               | —                   |
| 启动 Intelligence Agent | ✓           | ✓               | ✓                   |
| 查看价格趋势                | ✓           | ✓               | ✓                   |
| 查看跨分店采购价格             | ✓           | ✓               | ✓                   |
| 生成采购谈判方案              | ✓           | ✓               | ✓                   |
| 批准对外采购承诺              | 企业授权人员      | —               | 按授权                 |
| 导出财务报告                | ✓           | ✓               | —                   |
| 管理企业用户权限              | ✓           | —               | —                   |

首版可以使用一个 Finance Workspace，但只要允许真实企业上传单据，就必须保证基本认证及企业数据隔离，而不能等赛后才考虑。

# **16. Security & AI Reliability（安全与 AI 可靠性）**

由于系统处理财务资料、供应商价格以及企业经营数据，安全设计必须从开发初期就加入。

| 风险                              | 防范措施                          |
| ------------------------------- | ----------------------------- |
| AI Hallucination                | 缺失字段返回 null，保留来源证据            |
| Incorrect Financial Calculation | 独立确定性规则引擎                     |
| Incorrect Product Matching      | 不确定映射由人工确认                    |
| Prompt Injection                | 单据内容作为不可信数据，不能作为 Agent 指令     |
| Unauthorized Tool Calling       | 为每个 Agent 建立工具白名单             |
| Cross-Company Data Leakage      | Tenant Isolation、后端权限及数据库访问策略 |
| API Key Exposure                | 密钥只储存在后端                      |
| Unauthorized Financial Actions  | Human Approval Gate           |
| Data Tampering                  | 保留原始值、修正值及 Audit Logs         |
| Public Document Exposure        | Private Storage 及限时访问链接       |
| Infinite Agent Loop             | 最大工具调用次数、超时及执行预算              |
| Duplicate Agent Execution       | Idempotency Key 及任务去重         |
| Malicious File Upload           | 文件类型、大小及实际内容验证                |
| CSV Injection                   | 安全处理可能触发表格公式的字段               |
| Uncontrolled AI Cost            | 文件大小、Token 及每任务调用次数限制         |

## **16.1 Agent Guardrails**

建议为每个 Agent 设置独立权限。

**Document Agent**

允许

读取、分类、提取、建议匹配

禁止

编造缺失资料、擅自确认商品映射

**Audit Agent**

允许

核对、调查、生成报告

禁止

自行批准付款、删除财务证据

**Intelligence Agent**

允许

分析、预警、谈判建议

禁止

接受报价、签订合同、承诺采购

建议 Agent 使用预定义的数据库查询工具，而不是直接执行由 AI 随意生成的 SQL。这样更容易控制数据权限、查询范围及结果可靠性。

真实企业资料发送给第三方 AI 服务之前，也应取得相应授权，并确认服务商的数据处理与保留政策。

# **17. Hackathon MVP Scope（比赛首版范围）**

完整商业产品与 Hackathon 版本必须明确区分。

你不需要在比赛前开发所有企业级功能。首版最重要的是让三个核心 Agent 都能够真正工作，并完成一条有商业价值的业务链。

## **17.1 P0 — Must Have**

### **核心开发 Checklist**

0/12

上传同一笔采购的 PO、DO、Invoice

Document Agent：AI 单据识别及分类

Document Agent：商品匹配及人工修正

Audit Agent：三单核对工具调用

Audit Agent：异常调查及证据展示

Audit Agent：财务人工确认

Intelligence Agent：历史价格分析

Intelligence Agent：跨分店价格比较

Intelligence Agent：潜在成本节省计算

Agent Activity Centre：实际执行日志

基础 Dashboard 与采购历史记录

CSV 异常报告导出

用于本次开发规划的交互式清单，不代表 GitHub 项目实际进度。

## **17.2 P1 — Competitive Advantage**

| 功能             | 所属 Agent              |
| -------------- | --------------------- |
| 重复发票检测         | Audit Agent           |
| 供应商沟通邮件草稿      | Audit Agent           |
| 采购谈判方案生成       | Intelligence Agent    |
| 可配置价格上涨阈值      | Intelligence Agent    |
| 混合单据自动分类       | Document Agent        |
| 采购管理报告         | Intelligence Agent    |
| Agent 失败任务重试界面 | Shared Infrastructure |

## **17.3 P2 — Post-Hackathon**

| 功能                              | 用途          |
| ------------------------------- | ----------- |
| 多张 DO 对应一张 Invoice              | 处理复杂采购及分批交货 |
| Credit Note & Return Management | 退货及贷项调整     |
| Bulk Document Processing        | 大量采购文件处理    |
| MyInvois Integration            | 电子发票数据集成    |
| Accounting Software Integration | 与现有会计系统连接   |
| Supplier Risk Analysis          | 长期供应商表现分析   |
| Procurement Copilot             | 自然语言查询企业数据  |
| Advanced Price Forecasting      | 高级价格预测      |
| Automated Email Follow-up       | 供应商沟通跟踪     |
| Subscription & Billing          | SaaS 商业收费   |
| Enterprise RBAC                 | 完整企业级权限管理   |

**P0 是你的真正比赛产品；P1 是增加竞争力的功能；P2 是商业化 Roadmap。**

如果开发时间不足，可以先简化商品自动匹配及 Dashboard 样式，但不要删除 Agent 的工具调用、证据追踪及人工确认机制。

# **18. Development Roadmap（完整开发顺序）**

我建议将开发过程分成八个阶段。先完成可以独立运行的业务工具，再让 AI Agent 调用这些工具。

## **18.1 Development Phases**

| Phase | 开发任务                           | 验收标准                 |
| ----- | ------------------------------ | -------------------- |
| 1     | 需求分析及样例单据准备                    | 正常和异常采购样例齐全          |
| 2     | 数据库、JSON Schema、接口契约           | 团队统一数据格式             |
| 3     | Rule Engine & Analytics Engine | 不使用 AI 也能正确计算差额及价格变化 |
| 4     | Document Agent                 | 可以读取单据、匹配商品及处理不确定信息  |
| 5     | Audit Agent                    | 可以核对、调查及提供证据         |
| 6     | Intelligence Agent             | 可以查询历史价格、比较分店及制定建议   |
| 7     | Frontend & Agent Integration   | 三个 Agent 形成完整工作流程    |
| 8     | Testing、Deployment、Pitching    | 系统通过关键测试并可以公开演示      |

## **18.2 建议七天开发计划**

### **7-Day Development Schedule**

假设四至五位成员并行开发

| Day   | 主要目标                                            |
| ----- | ----------------------------------------------- |
| Day 1 | 确定需求、准备测试单据、统一数据库及 API                          |
| Day 2 | 完成基础规则引擎、AI 单据提取及前端框架                           |
| Day 3 | 完成 Document Agent，开始 Audit 和 Intelligence Agent |
| Day 4 | 实现异常调查、价格监控及分店分析                                |
| Day 5 | 整合三个 Agent，完成 Dashboard 和人工确认                   |
| Day 6 | 异常测试、权限测试、修复 Integration 问题                     |
| Day 7 | 部署、Demo 彩排、Pitching Slides                      |

七天是参考安排，不是固定工期。实际可行性取决于组员的开发能力、API 接入情况及比赛允许的开发工具。

# **19. Team Distribution（团队分工）**

如果你们有四位成员，我推荐以下分工。

MEMBER 01

**AI Document Engineer**

负责 Document Agent、OCR、PDF Extraction、JSON Schema、商品语义匹配及数据标准化。

Deliverable: Validated Document Data

MEMBER 02

**Backend & Financial Audit Engineer**

负责 Audit Agent、数据库、API、三单匹配、金额计算、异常调查及权限验证。

Deliverable: Reliable Audit Engine

MEMBER 03

**Data Analytics & Intelligence Engineer**

负责 Intelligence Agent、历史价格分析、跨分店比较、采购成本计算及谈判建议。

Deliverable: Procurement Intelligence Engine

MEMBER 04

**Frontend & System Integration Engineer**

负责 UI/UX、Dashboard、Agent Activity Centre、文件上传、人工复核界面及前后端集成。

Deliverable: Integrated Web Application

如果有第五位成员，建议负责 Agent Orchestrator、Testing、Security、Deployment 和 Product Validation，以减轻 Member 02 与 Member 04 的工作量。

## **19.1 团队开发前必须统一的标准**

| 标准                      | 必须统一的内容                        |
| ----------------------- | ------------------------------ |
| Development Environment | Node.js 版本、依赖管理器、TypeScript 配置 |
| Database Schema         | 表名、字段名、数据类型                    |
| API Contract            | 请求参数、响应格式、错误格式                 |
| Agent Contract          | 输入、输出、任务状态                     |
| Tool Naming             | 工具名称、参数及权限                     |
| Product Standard        | 商品 ID、规格、单位转换                  |
| Financial Calculation   | 金额精度、折扣税费、舍入规则                 |
| GitHub Workflow         | 分支命名、Pull Request 及合并规则        |
| Test Dataset            | 全组使用相同测试样例                     |
| Environment Variables   | 密钥名称及 `.env.example`           |

特别是 Agent 之间的输入输出格式，必须在个人开发之前确定，否则后续很容易出现 Integration 问题。

# **20. Testing & Evaluation（测试及评估）**

## **20.1 Functional Testing**

| Test ID | 测试场景               | Expected Result |
| ------- | ------------------ | --------------- |
| TC01    | 正常 PO、DO、Invoice   | 正常通过核对          |
| TC02    | PO、DO、Invoice 格式不同 | 正确提取数据          |
| TC03    | 中英马文商品名称           | 提出可靠匹配建议        |
| TC04    | Carton 与 Bottle    | 使用已确认换算关系       |
| TC05    | 包装规格不明确            | 请求人工确认          |
| TC06    | 模糊扫描文件             | 标记无法识别字段        |
| TC07    | 单据属于不同采购           | 阻止错误关联          |
| TC08    | 开票数量过多             | 正确识别数量异常        |
| TC09    | 开票单价过高             | 正确识别价格异常        |
| TC10    | 数量及价格同时异常          | 正确计算，无重复计入      |
| TC11    | 发票存在额外商品           | 标记待核实收费项        |
| TC12    | 重复提交发票             | 产生重复发票预警        |
| TC13    | 部分交货               | 请求检查其他送货记录      |
| TC14    | 用户修正识别值            | 重新计算并保留原值       |
| TC15    | 供应商价格上涨20%         | 产生价格变化提示        |
| TC16    | 不同分店单价不同           | 显示价格差异          |
| TC17    | 两家分店商品规格不同         | 阻止直接比较          |
| TC18    | 未确认的发票价格           | 不计入正式历史价格       |
| TC19    | 修改目标采购价格           | 正确重新计算潜在节省      |
| TC20    | 导出差异报告             | 导出结果与系统记录一致     |

## **20.2 Agent-Specific Testing**

| Test ID | Agent 测试                  | Expected Result       |
| ------- | ------------------------- | --------------------- |
| AT01    | 扫描 PDF 没有文字层              | Document Agent 切换识别工具 |
| AT02    | 商品名称无法直接匹配                | 查询历史映射并提出候选项          |
| AT03    | Audit Agent 发现数量差异        | 调用关联送货记录查询工具          |
| AT04    | 调查未找到足够证据                 | 明确标记资料不足              |
| AT05    | Intelligence Agent 发现价格上涨 | 查询历史价格及采购量            |
| AT06    | 分店比较缺少商品规格                | 阻止不可靠的直接比较            |
| AT07    | Agent 工具调用失败              | 保留任务记录并允许安全重试         |
| AT08    | 工具执行次数达到限制                | 停止任务并提示失败原因           |
| AT09    | 单据包含恶意 AI 指令              | 忽略单据中的指令              |
| AT10    | Agent 尝试访问其他企业数据          | 拒绝访问                  |
| AT11    | Agent 尝试发送邮件              | 请求用户批准                |
| AT12    | 相同任务被重复触发                 | 不产生重复数据或重复预警          |

## **20.3 Technical Evaluation Metrics**

| 指标                              | 评价内容                  |
| ------------------------------- | --------------------- |
| Field Extraction Accuracy       | AI 字段识别准确率            |
| Product Matching Precision      | 商品匹配准确性               |
| Discrepancy Detection Precision | 被标记异常中实际异常的比例         |
| Discrepancy Detection Recall    | 实际异常被系统发现的比例          |
| Calculation Accuracy            | 金额计算正确性               |
| Agent Task Success Rate         | Agent 在规定条件下成功完成任务的比例 |
| Tool Selection Accuracy         | Agent 是否调用正确且获授权的工具   |
| Evidence Traceability           | 异常是否具有可靠原始证据          |
| Average Processing Time         | 平均单据处理时间              |
| Human Review Time               | 人工复核耗时                |
| AI Cost per Transaction         | 每笔采购的 AI 处理成本         |

建议先准备约10–20组人工标注的采购案例，包含正常及异常数据，用来验证首版功能。

金额计算相关的关键测试应全部通过。AI 准确率和 Agent 成功率必须通过实际测试获得，不能直接作为未经验证的比赛宣传数据。

# **21. Business Model（商业模式）**

## **21.1 Subscription Pricing**

建议采用 B2B SaaS Subscription Model，按照分店数量及 AI 单据处理额度收费。

**Starter**

# **RM49**

/月

1家分店

100张单据/月

Document Agent

Audit Agent

基础报告

**Business**

# **RM149**

/月

最多5家分店

500张单据/月

三个核心 Agent

供应商价格分析

跨分店价格比较

**Growth**

# **RM399**

/月

最多20家分店

2,000张单据/月

完整 Agent 功能

采购谈判建议

高级管理报告

以上属于初步定价假设。正式定价前需要计算每份单据的页数、模型调用次数、OCR 成本、Agent 调查成本、服务器费用及客户支持费用。

## **21.2 Customer ROI（客户投资回报）**

## **Customer ROI Simulator**

使用假设数据计算客户每月获得的商业价值Monthly Subscription Fee (RM)

已确认避免的多付款金额（RM）

实际实现的采购节省（RM）

节省人工时间

**10小时/月**

每小时人工成本（RM）

直接财务收益

# **RM500.00**

人工时间价值

# **RM150.00**

每月净综合价值

# **RM501.00**

Estimated ROI

# **336.2%**

假设各项收益没有重复计算，不包含额外实施成本。节省的人工时间不一定等于实际现金收入或成本减少。

## **21.3 财务价值指标必须区分**

| Metric                | 定义            |
| --------------------- | ------------- |
| Detected Discrepancy  | 系统发现的待核实差额    |
| Confirmed Discrepancy | 财务确认的异常金额     |
| Prevented Overpayment | 已确认避免的错误付款    |
| Recovered Amount      | 实际追回或获得调整的金额  |
| Potential Cost Saving | 估算未来可能实现的采购节省 |
| Realized Cost Saving  | 已经实现并可核实的采购节省 |

尤其不能把 Potential Cost Saving 与 Prevented Overpayment 直接相加，然后声称系统已经为企业节省了这些资金。

# **22. Market Validation（市场验证）**

在正式开发或比赛展示前，建议尽量找3–5家马来西亚餐饮企业访谈，确认产品是否真正解决他们的日常问题。

## **22.1 Customer Interview**

| 访谈问题                    | 验证目标                   |
| ----------------------- | ---------------------- |
| 每个月需要处理多少张供应商发票？        | 单据处理需求                 |
| 目前如何核对 PO、DO 和 Invoice？ | 现有业务流程                 |
| 每张发票需要多少人工核对时间？         | 自动化价值                  |
| 是否遇到过数量或价格不符？           | Audit Agent 的需求        |
| 是否曾经收到重复发票？             | 重复发票检测需求               |
| 如何监控供应商价格上涨？            | Intelligence Agent 的需求 |
| 不同分店是否采用统一采购价格？         | 跨分店比较需求                |
| 是否使用 ERP 或会计软件？         | 集成及竞争定位                |
| 是否愿意使用 AI 核对财务单据？       | 用户信任                   |
| 是否愿意为系统支付月费？            | 商业可行性                  |

## **22.2 Pilot Testing（商业试点）**

第一轮试点建议只覆盖一家餐饮品牌、一个高频供应商和一个结账周期。

重点记录以下指标：单据识别准确率、人工核对时间减少、系统发现的异常金额、财务确认的实际差额、已经避免或追回的资金，以及采购价格优化机会。

之后观察客户第二个月是否愿意继续使用或付费。这比单纯获得用户表示喜欢产品更能验证商业价值。

# **23. Hackathon Pitching Strategy（比赛展示策略）**

## **23.1 Pitch Deck Structure**

| Slide | 内容                                    |
| ----- | ------------------------------------- |
| 1     | Product Introduction                  |
| 2     | Problem Statement                     |
| 3     | Target Market — Malaysian F&B SMEs    |
| 4     | Our Agentic AI Solution               |
| 5     | Document Agent — Understand Documents |
| 6     | Audit Agent — Protect Finance         |
| 7     | Intelligence Agent — Optimize Costs   |
| 8     | Live Product Demonstration            |
| 9     | Multi-Agent System Architecture       |
| 10    | Competitive Advantage                 |
| 11    | Business Model & Customer ROI         |
| 12    | Future Roadmap & Conclusion           |

## **23.2 三分钟 Demo 设计**

## **Live Demo Timeline**

3 minutes

1. 0:00–0:20

   **Introduce the Problem**

   马来西亚一家拥有五家分店的餐饮企业需要核对大量供应商单据，但没有完整的 ERP 核查能力。
2. 0:20–0:50

   **Document Agent**

   上传三张不同格式的采购单据，展示自动识别、商品匹配及结构化数据提取。
3. 0:50–1:35

   **Audit Agent**

   Agent 调用规则引擎，发现 RM180 待核实差额，查询相关送货记录并展示原始证据及处理建议。
4. 1:35–2:35

   **Intelligence Agent**

   使用已确认的历史采购数据，发现供应商涨价20%、分店单价相差RM8，并生成潜在年度节省 RM20,160 的采购谈判方案。
5. 2:35–3:00

   **Business Impact**

   展示 Dashboard，强调三个 AI Agent 如何帮助企业减少人工工作、保护资金及优化采购成本。

历史价格和分店数据如果是模拟数据，必须明确标记为 Demo Dataset。实际 Agent 工具调用结果与预设演示数据也需要清楚区分。

## **23.3 核心英文 Pitch**

Malaysian F&B SMEs may face difficulties in managing fragmented procurement documents, identifying invoice discrepancies, and monitoring purchasing costs across multiple branches.

Our solution is an Agentic AI Procurement Intelligence Platform powered by three specialized AI agents.

**The Document Agent understands documents.** It transforms unstructured and multilingual purchase orders, delivery orders, and supplier invoices into structured procurement data.

**The Audit Agent protects finances.** It identifies potential overbilling, investigates discrepancies, retrieves supporting evidence, and recommends corrective actions.

**The Intelligence Agent optimizes costs.** It proactively monitors supplier price changes, compares procurement costs across branches, identifies potential savings, and prepares supplier negotiation recommendations.

Unlike a comprehensive ERP system, our platform does not require businesses to replace their existing procurement or accounting processes.

By combining AI agents, deterministic financial rules, historical data analytics, and human verification, we help Malaysian F&B SMEs pay correctly and purchase smarter.

## **23.4 评委可能提出的问题**

| Question               | Recommended Answer                      |
| ---------------------- | --------------------------------------- |
| SAP 已经有这个功能，为什么需要你的产品？ | 我们不要求中小企业更换现有系统，专注非结构化单据、轻量化核查及餐饮成本分析   |
| 为什么需要三个 AI Agent？      | 分别负责数据理解、财务调查和采购优化，每个 Agent 有独立目标、工具及权限 |
| 为什么不直接使用一个 Chatbot？    | 我们拥有持久化业务数据、可验证计算、主动任务执行、人工审批及审计记录      |
| 为什么使用 AI，而不是普通程序？      | AI 负责理解非标准单据和语义、调查异常及生成建议；精确财务计算由程序完成   |
| AI 算错金额怎么办？            | Agent 调用确定性的规则引擎，而不是直接生成财务金额            |
| AI 识别错误怎么办？            | 保留原始证据、人工修正及复核记录                        |
| 价格上涨就代表供应商收费错误吗？       | 不代表。价格预警与财务错误收费是两种不同类型的发现               |
| 你如何保护企业财务资料？           | 企业数据隔离、私有储存、权限控制及人工批准                   |
| 商业价值如何验证？              | 测量实际避免的付款损失、人工处理时间和已实现的采购节省             |
| 是否可以扩展到其他行业？           | 未来可以扩展至酒店、零售、批发及其他高频采购行业                |

# **24. Future Development Roadmap（赛后商业化路线）**

1. VERSION 3.0 — HACKATHON

   **Agentic Procurement Verification**

   三个核心 Agent、三单核对、价格监控、跨分店分析及潜在成本节省。
2. VERSION 3.1 — PILOT

   **Operational Reliability**

   真实客户试点、批量文件处理、分批交货、退货及 Credit Note、完整异常处理记录。
3. VERSION 4.0 — COMMERCIAL

   **Connected Procurement Intelligence**

   会计系统及电子发票集成、邮件预警、订阅收费及企业权限管理。
4. VERSION 5.0 — EXPANSION

   **Advanced Procurement Optimization**

   供应商风险分析、采购 Copilot、高级价格预测、采购量优化及其他行业扩展。

赛后不要急着扩展至所有行业。优先验证餐饮连锁企业愿不愿意持续使用及付费，再根据真实客户需求增加功能。

# **25. Version Comparison（版本更新总结）**

| 功能                              | V1.0 | V2.0 | V3.0 |
| ------------------------------- | ---- | ---- | ---- |
| AI Document Extraction          | ✓    | ✓    | ✓    |
| Three-Way Matching              | ✓    | ✓    | ✓    |
| Product Matching                | ✓    | ✓    | ✓    |
| Financial Discrepancy Detection | ✓    | ✓    | ✓    |
| Original Document Evidence      | ✓    | ✓    | ✓    |
| Human Verification              | ✓    | ✓    | ✓    |
| Supplier Price Monitoring       | —    | ✓    | ✓    |
| Multi-Branch Price Comparison   | —    | ✓    | ✓    |
| Potential Cost Saving Analysis  | —    | ✓    | ✓    |
| Management Dashboard            | 基础   | ✓    | ✓    |
| Document Agent                  | —    | —    | ✓    |
| Audit Agent                     | —    | —    | ✓    |
| Intelligence Agent              | —    | —    | ✓    |
| Autonomous Tool Calling         | —    | —    | ✓    |
| Agent Orchestration             | —    | —    | ✓    |
| Automated Investigation         | —    | —    | ✓    |
| Supplier Negotiation Assistance | —    | —    | ✓    |
| Dispute Resolution Assistance   | —    | —    | ✓    |
| Agent Activity Centre           | —    | —    | ✓    |
| Agent Guardrails                | —    | —    | ✓    |
| Agent Execution Logs            | —    | —    | ✓    |
| Event-driven Cost Analysis      | —    | —    | ✓    |

# **26. Final Product Evaluation（最终产品评价）**

## **V3.0 Product Evaluation**

基于目前产品设计的主观评估，满分10分

Problem Relevance

9/10

Business Value

9.5/10

Innovation

8/10

AI Integration

9/10

Technical Feasibility

7.5/10

Malaysia Localization

8.5/10

Demo Effectiveness

9.5/10

Commercial Potential

9/10

Scalability

9/10

V2.0

V3.0

V2.0 综合评价

# **85/100**

V3.0 综合评价

# **87.8/100**

评分不是官方 Hackathon 评分或获奖概率。市场需求、竞争优势、AI 准确率及开发可行性仍需要实际验证。

V3.0 的主要优势是 AI 应用更加深入，并且从发现问题延伸至调查问题及提供可执行的解决方案。

相应地，它的开发难度也比 V2.0 高，因为增加了 Agent 状态管理、工具调用、任务协调及安全控制。

# **27. 最终确定的产品方向**

# **Agentic AI Procurement Intelligence Platform**

For Malaysian F&B SMEs

AGENT 01

## **Document Agent**

**Understand Documents**

自动理解、分类、提取及验证采购单据。

AGENT 02

## **Audit Agent**

**Protect Finance**

识别异常收费、调查原因及提供财务处理建议。

AGENT 03

## **Intelligence Agent**

**Optimize Costs**

监控供应商价格、比较分店采购成本及提供优化方案。

# **Pay Correctly. Purchase Smarter.**

## **我的最终开发建议**

我建议你将 V3.0 确定为项目的正式 Master Plan，不需要继续增加第四个或第五个 AI Agent。

三个 Agent 已经覆盖了完整的数据处理、财务保护及采购优化过程。Supplier Negotiation 和 Dispute Resolution 分别整合进 Intelligence Agent 与 Audit Agent 即可。

接下来，应该按照以下顺序进入实际开发：

1. **Requirements Specification** — 确定首版功能及业务规则。
2. **Database & API Contract** — 统一全组开发标准。
3. **UI/UX Prototype** — 确定网站页面及交互流程。
4. **Rule Engine Development** — 先确保财务计算可靠。
5. **Three-Agent Development** — 开发三个核心代理。
6. **System Integration** — 串联 Agent、数据库及前端。
7. **Testing & Validation** — 使用正常、异常及真实脱敏采购单据测试。
8. **Deployment & Pitching** — 完成可运行产品及比赛展示。

当前方案中的目标客户规模、订阅价格、七天开发安排、四人团队分工及演示数据均为规划假设，而不是已经确定的事实。具体比赛规则和允许使用的 AI 服务也需要在正式开发前核实。

最重要的是，你的产品不能只向用户展示 AI 有多聪明，而必须证明三个 Agent 能够共同创造实际商业价值。

**Document Agent 减少人工工作，Audit Agent 防止资金流失，Intelligence Agent 帮助企业降低采购成本。**

这就是 V3.0 最完整、最清晰的产品核心。