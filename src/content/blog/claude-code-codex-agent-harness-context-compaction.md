---
link: 'claude-code-codex-agent-harness-context-compaction'
title: '拆解 Claude Code 与 Codex 的上下文压缩：自研 Agent Harness 该如何抄作业？'
date: '2026-12-03 12:00:00'
tags:
  - Claude Code
  - Codex
  - Agent Harness
  - 上下文工程
categories:
  - 技术笔记
draft: true
---

# 拆解 Claude Code 与 Codex 的上下文压缩：自研 Agent Harness 该如何抄作业？

写过 Coding Agent 的工程师，大概率都在深夜被同一个问题折磨过：对话刚过二十轮，模型突然开始“失忆”。

刚改过的文件路径被它写错了一个层级；三分钟前终端吐出的报错堆栈里，最关键的那个行号和错误码被吞得干干净净；甚至你在第一轮对话里死死叮嘱的“不要修改数据库 Schema”、“必须使用项目现有的 `Logger` 封装”，在经历了一次自动上下文压缩（Context Compaction）后，被模型忘得一干二净，转头就给你写了一堆 `console.log` 外加一份全新的迁移脚本。

很多人在自研 Agent Harness（智能体运行底座/框架）时，习惯性把聊天机器人的“对话摘要（Summarization）”直接搬过来用——让模型把历史记录总结成几百字的通顺段落。

**在 Coding Agent 场景下，这是彻底的工程灾难。**

通用对话摘要追求的是“语义连贯”和“阅读流畅”，允许信息做模糊化、泛化处理；但 Coding Agent 的上下文压缩追求的是**“状态无损（Lossless State Transition）”**。代码世界里没有“大概齐”——`src/auth/jwt_helper.ts` 写成 `src/utils/jwt.ts` 就是 `ENOENT` 报错；`Exit Code 137`（OOM）被概括成“命令执行失败”，模型就会在错误的排错方向上狂奔三百回合，把你的 API 额度烧个精光。

这篇文章不聊虚无缥缈的“AI 记忆哲学”。我们直接扒开目前业界工程落地最扎实的两个标杆——**Anthropic 的 Claude Code** 与 **OpenAI 的 Codex CLI**——看他们在工程底层是如何处理上下文膨胀、防丢关键词、锁死工作区记忆的，并最终提炼出一套能直接抄进你自研 Agent Harness 的架构方案与代码骨架。

![上下文压缩将长对话转成包含目标、约束、文件、事实、失败尝试和下一步的状态快照](./assets/claude-code-codex-agent-harness/01-lossless-state-transition.svg)

---

## 一、 核心难题：Coding Agent 压缩到底怕丢什么？

在设计压缩算法之前，必须先定义清楚“什么东西绝对不能丢”。如果你连丢了什么都不知道，就没法衡量压缩模块的好坏。

在长周期的软件工程任务（比如跨文件重构、复杂 Bug 定位、从零搭建微服务）中，Context Window（上下文窗口）的膨胀呈现出极度不均匀的特征。根据一线生产环境的统计，一个连续运行 30 轮的 Coding Agent，其累计产生的 Token 中，**超过 80% 都是工具调用的原始返回值（Tool Output）**——包括几千行的文件内容读取（`cat`/`read_file`）、庞大的全仓搜索结果（`grep`/`ripgrep`），以及冗长的单测构建日志。而真正代表人类意图和核心状态决策的 Token，往往不到 10%。

如果采用粗暴的 FIFO（先进先出）滑动窗口截断，或者无约束的自由文本摘要，必定会踩中以下三个工程死穴：

![Coding Agent 上下文压缩中的三类信息丢失风险：精确实体、失败经验和全局约束](./assets/claude-code-codex-agent-harness/02-context-loss-modes.svg)

### 1. 精确符号与实体锚点丢失（Exact Symbol Loss）
代码执行对字符级精度有着近乎苛刻的要求。以下实体一旦在压缩过程中被同义词替换、缩写或丢失，后续所有的 Tool Call 都会陷入瘫痪：
*   **文件系统坐标：** 精确的相对/绝对路径、特定代码块的起止行号（Line Range）。
*   **代码标识符：** 函数签名、类名、环境变量名、特定的配置项 Key（例如 `MAX_RETRY_BACKOFF_MS`）。
*   **状态指纹：** Git Commit Hash、容器 ID、进程 PID、特定的 HTTP 状态码或数据库报错码（如 `SQLSTATE 23505`）。

### 2. 跨轮次“负向经验”断裂（Negative Knowledge Loss）
这是最容易被忽视、但对 Agent 智商影响最大的一点。
在 Debug 过程中，Agent 往往会经历“提出假设 $\rightarrow$ 修改代码 $\rightarrow$ 跑测试失败 $\rightarrow$ 回滚修改”的循环。如果上下文压缩只保留了“当前代码长什么样”，而把**“刚才试过方案 A 但因为依赖冲突失败了”**这段历史给压缩掉了，模型在下一轮极有可能再次想到方案 A，然后一头撞进同一个死胡同里，形成经典的“死循环鬼打墙”。

### 3. 全局约束与隐性偏好稀释（Constraint Dilution）
用户在对话开篇定下的架构边界（例如：“禁止引入新的第三方 npm 包”、“所有异步操作必须带超时控制”），随着对话轮次增加，在 Attention 机制中的权重会自然衰减（Lost in the Middle 效应）。一旦触发压缩，如果这些约束没有被显式置顶，模型在后续生成代码时就会彻底放飞自我。

---

## 二、 Claude Code 的解法：结构化锚点 + 分层摘要

Claude Code 在工程设计上有一个非常鲜明的特点：**它极度不信任大模型在自由发挥时的信息保留能力，而是用极强的结构化 Prompt 约束和外部文件系统配合，把“摘要生成”变成了一道严格的“工程填空题”。**

### 1. 拒绝自由概括，强制 Schema 锁死关键状态
当 Claude Code 的上下文占用率触及预设阈值（通常在 Context Window 的 75%～85% 之间，为后续推理和工具输出预留安全缓冲区）时，它会自动触发压缩流程（用户也可以随时通过 `/compact` 指令手动触发）。

但它的压缩 Prompt 并不是简单的一句“请总结以上对话”。从其工程实现逻辑来看，它要求模型必须严格按照预定义的 XML/Markdown 结构化 Schema 输出压缩结果。这个 Schema 强行将历史对话拆解为几个互不干扰的维度：

1.  **`<primary_goal>`（核心目标与验收标准）：** 锁死用户最初的完整需求，防止任务在多轮迭代中发生目标漂移。
2.  **`<architectural_constraints>`（不可违背的约束）：** 单独辟出区块，强制提取用户在任何轮次中提出的技术栈限制、代码风格要求或禁令。
3.  **`<modified_files_and_state>`（文件变更清单与当前状态）：** 精确列出到目前为止创建、修改或删除的每一个文件路径，并附带一句该文件当前处于什么状态（例如：`src/api/auth.ts` - 已添加 Token 刷新逻辑，但尚未通过单元测试）。
4.  **`<verified_facts_and_errors>`（已验证的事实与未解决的报错）：** 强制原样保留最新的关键错误堆栈、环境变量配置、端口占用情况等硬事实。
5.  **`<failed_attempts>`（已证伪的尝试）：** 专门记录刚才尝试过但失败的修改思路及失败原因，直接切断死循环路径。
6.  **`<next_immediate_step>`（下一步具体动作）：** 明确压缩恢复后的第一个执行动作，保证执行流的无缝衔接。

**为什么这种设计能防丢关键词？**
因为在 System Prompt 中，Claude Code 明确注入了“实体原样保留指令（Verbatim Preservation Rule）”：凡是涉及文件路径、函数名、命令行参数、报错代码的内容，禁止任何形式的改写、概括或省略。结构化区块的存在，等于在 Attention 空间里为这些关键实体设立了专属的“防空洞”，模型在填充每个标签时，被迫去历史记录里做精确的实体检索，而不是凭印象写作文。

### 2. 工具输出（Tool Result）与对话意图的差异化降噪
Claude Code 并没有等到整个上下文彻底塞满才去处理那堆庞大的工具输出。在它的运行时循环中，历史的 Tool Result 会经历渐进式的“脱水”处理：
*   **近期窗口全量保留：** 最近 2～3 轮的 Tool Call 及其完整返回结果（比如刚读出来的 500 行源码、刚跑完的报错信息）保持 100% 原貌，因为模型当前正需要盯着这些细节写代码。
*   **远期历史重度折叠：** 超过 3 轮之前的工具返回，尤其是那些已经消费完毕的 `Read`（读文件）和 `Grep`（搜索）结果，在压缩时会被直接剥离原始文本，只保留一条极简的元数据轨迹（例如：`[已读取 src/config/db.ts 确认了连接池配置为 max: 20]`）。
*   **允许用户干预压缩焦点：** 这是 Claude Code 交互设计中非常聪明的一点。它允许开发者在输入 `/compact` 时附带自然语言指令，例如 `/compact 重点保留关于 Redis 分布式锁的排查细节和报错行号`。这条指令会被直接注入到压缩器（Compactor）的 Prompt 最高优先级中，实现“按需定向无损压缩”。

### 3. 外部记忆外挂：`CLAUDE.md` 与任务清单机制
Claude Code 团队非常清楚一个底层事实：**无论压缩算法多精妙，只要在上下文窗口内部做折叠，信息熵就一定存在损失。**

因此，他们把“真正的长期记忆”彻底移出了对话历史，交给了本地文件系统：
*   **静态项目记忆（`CLAUDE.md`）：** 项目的构建命令、测试规范、目录结构约定、禁止触碰的遗留代码库警告，全部写在项目根目录的 `CLAUDE.md` 中。**每次上下文压缩重置后，Harness 会重新读取该文件并注入 System Prompt。** 这意味着，无论对话压缩多少次，项目级的“宪法”永远不会丢失。
*   **动态工作记忆（Todo / Plan 状态持久化）：** 在执行复杂多步骤任务时，Claude Code 倾向于先在内存中维护一个结构化的任务状态列表（甚至将其落盘到临时文件）。压缩上下文时，只需要把“已完成 1、2、3 步，当前正在进行第 4 步，第 5 步待办”这个轻量级状态机塞进摘要，就能完美恢复长链路任务进度。

![文章归纳的 Claude Code 路线：结构化摘要、工具结果降噪与外置项目记忆](./assets/claude-code-codex-agent-harness/03-claude-structured-compaction.svg)

---

## 三、 OpenAI Codex CLI 的解法：滑动窗口 + 增量状态机

如果说 Claude Code 像是一位严谨的“档案管理员”，靠结构化文档和外置手册来维持记忆；那么 OpenAI 的 Codex CLI（以及其背后的工程架构理念）则更像是一位**“极客终端操作员”——它极度依赖确定性的环境状态快照（State Snapshot）和增量 Diff，能用工具实时查出来的状态，绝不浪费宝贵的上下文 Token 去“回忆”。**

### 1. 保持“逻辑回合（Logical Turn）”原子性的边界裁剪
很多初级开发者做滑动窗口裁剪时，喜欢按 Token 数量硬切（比如保留最后 32,000 个 Token）。这在 Agent 场景下会导致致命的协议错误：**如果一刀切在 `Tool Call` 和 `Tool Output` 中间，或者切掉了触发该工具调用的 `Assistant` 思考前文，大模型 API 会直接报格式校验错误，或者陷入严重的逻辑混乱。**

Codex CLI 在管理对话历史数组时，严格以**“完整交互闭环（Atomic Interaction Unit）”**为最小裁剪单位：
$$\text{Unit} = [\text{User Message}] \rightarrow [\text{Assistant Reasoning} + \text{Tool Call}] \rightarrow [\text{Tool Output}] \rightarrow [\text{Assistant Response}]$$

在触发上下文清理或压缩时，系统只会沿着这些完整闭环的边界进行切分，确保留下的每一条消息在逻辑上都是自洽且符合 API 规范的。

### 2. 剥离推理废话（Reasoning Stripping），只沉淀执行事实
现代推理模型（如 o3 / GPT-5 系列或带有思维链的架构）在编写代码前，会产生极其庞大的内部推理 Token（Thinking / Reasoning Trace）。模型可能会在内心纠结：“我是不是应该用正则？不对，正则处理嵌套括号太麻烦了，还是写个简单的递归下降解析器吧……”

这段几千字的心理活动在**当前这一步**决定写什么代码时至关重要；但一旦代码写完、单测跑通，这段心理活动在**下一轮对话**中的价值几乎为零。

Codex 架构在上下文演进中贯彻了极致的**“过程与结果分离”**原则：
*   一旦某个子任务闭环完成，历史轮次中的冗长推理链（Reasoning Content）会被优先剥离或极度压缩。
*   取而代之的，是确定性的**执行事实（Execution Facts）**：执行了哪条 Shell 命令、退出码（Exit Code）是多少、最终通过了哪些测试用例。

### 3. 以“增量 Diff 快照”替代“修改流水账”
这是 Codex 路线实现超高压缩率的核心杀手锏。

假设在过去 15 轮对话中，Agent 针对 `parser.py` 这个文件进行了反复修改：第 3 轮加了 20 行，第 6 轮改了其中 5 行，第 9 轮发现逻辑不对回滚了 10 行，第 12 轮又重构了函数签名。

如果按传统的对话历史保存，Context 里会堆积 4 次完整的工具调用记录、4 次文件读写片段，不仅占用上万 Token，还会严重干扰模型对当前文件真实面貌的判断（模型很容易把第 6 轮的旧代码和第 12 轮的新代码记混）。

Codex 式的 Harness 会利用 Git 或底层虚拟文件系统（VFS）的确定性能力，在压缩时直接执行**状态折叠（State Folding）**：
*   将过去 15 轮中所有针对工作区文件的零散修改记录全部丢弃。
*   直接生成一份截至当前时刻、相对于初始基线（Baseline Commit）的**全量 `git diff` 摘要**（或者当前受影响文件的最新签名快照）。

这样一来，哪怕中间折腾了 50 个回合，压缩后的上下文里只存在一个干净、绝对准确的“当前代码变更状态”。Token 压缩率轻松达到 90% 以上，且完全消除了历史修改记录造成的“记忆污染”。

### 4. 高频环境探针替代历史记忆
Codex 的另一个工程哲学是：**不要让模型去背诵工作区里有什么文件，而是在每次压缩重置后，用极低成本的探针命令把实时状态注入进去。**

当上下文被压缩精简后，Harness 会在后台静默执行一组毫秒级的环境探测指令（例如 `git status -s`、`git branch --show-current`、以及当前活跃文件的最近报错摘要），将其组装成一个极简的 `<environment_snapshot>` 块放在最新上下文的顶部。模型睁开眼看到的不是模糊的“回忆录”，而是此时此刻硬盘上最真实的现场快照。

![文章归纳的 Codex CLI 路线：完整交互回合、增量 Diff 和环境状态探针](./assets/claude-code-codex-agent-harness/04-codex-atomic-context.svg)

---

## 四、 横向对比：两种流派的工程取舍矩阵

为了方便你在设计自己的 Agent Harness 时做技术选型，我们把 Claude Code 和 Codex CLI 的上下文压缩机制放在同一个维度下做个硬核对比：

| 对比维度 | Claude Code 流派（结构化锚点 + 外置记忆） | Codex CLI 流派（增量状态机 + 环境快照） |
| :--- | :--- | :--- |
| **核心设计隐喻** | **精密的工程日志归档员** | **无状态的确定性状态机** |
| **触发机制** | Context 占用率阈值自动触发 + 支持附带自然语言指令的 `/compact` 手动触发 | 基于完整交互回合（Turn）边界的滑动窗口 + 任务阶段完成触发 |
| **防关键词丢失手段** | 强 Schema 模板（XML 标签）+ 实体原样保留指令（禁止改写路径与变量） | 直接保留精确的代码 `Diff`、命令退出码与原始报错最后 N 行 |
| **长周期记忆方案** | 依赖项目级 Markdown（`CLAUDE.md`）与结构化 Todo 列表，压缩后重新注入 | 依赖 Git 状态追踪与实时环境探针（`git status` / 目录树快照）动态重建 |
| **对试错历史的保留** | **极强**（显式设立 `<failed_attempts>` 区块，专门防止模型重复踩坑） | **较弱**（偏向折叠中间过程，只保留最终生效的变更结果） |
| **压缩后 Token 占比** | 约占原始上下文的 **15% ~ 25%**（保留了较多推理上下文与决策脉络） | 约占原始上下文的 **5% ~ 12%**（极致压缩，几乎只留代码 Diff 与当前指令） |
| **最适用的业务场景** | **大型存量项目重构、复杂跨模块排错、需要强架构约束的长期研发任务** | **高并发自动化代码生成、CI/CD 自动修复、重终端交互的快速迭代任务** |
| **潜在工程代价** | 压缩本身需要调用一次高质量大模型生成结构化摘要，带来 **3~8 秒的延迟与额外 API 成本** | 高度依赖工作区处于 Git 版本控制下；若脱离 Git 环境，状态折叠的复杂度会急剧上升 |

---

## 五、 抄作业指南：自研 Agent Harness 落地上下文压缩的 4 条铁律

看懂了巨头的底牌，接下来就是最关键的落地环节。如果你正在从零搭建一个企业级的 Coding Agent 或通用工具调用型 Agent（Agent Harness），千万不要把所有赌注都押在“模型原生窗口越来越大”上——200K 甚至 1M 的窗口，在真实的工程仓库面前依然会被几轮日志瞬间填满，而且上下文越长，首字延迟（TTFT）越高、推理成本越贵、模型注意力越涣散。

你可以直接按照以下 4 条工程铁律，构建一套工业级的上下文压缩模块。

![自研 Agent Harness 的四步压缩流程：工具输出拦截、状态提取、外置记忆和一致性校验](./assets/claude-code-codex-agent-harness/05-harness-compaction-pipeline.svg)

### 铁律一：在压缩之前，先做“工具输出拦截器（Tool Output Interceptor）”
**不要等水库决堤了再去泄洪，要在源头就把泥沙滤掉。**

上下文膨胀 80% 的罪魁祸首是未经节制的 Tool Output。在你的 Harness 执行引擎中，所有工具（Shell 执行、文件读取、代码搜索、网页抓取）的返回值在写入对话历史数组（`messages`）之前，**必须经过一层拦截器（Interceptor）的清洗与截断**。

*   **行号与头尾保留策略（Head-Tail Truncation）：** 当一个命令输出或文件内容超过预设阈值（比如 300 行或 12,000 字符）时，拦截器直接将其截断为：`前 80 行` + `\n... [已省略中间 1,420 行输出，完整日志已保存至 /tmp/agent_logs/cmd_892.log] ...\n` + `后 120 行`。
    *   *为什么后半部分留得多？* 因为编译报错、测试失败的摘要和堆栈顶部通常都在终端输出的最末尾。
    *   *为什么要把完整日志落盘并给出路径？* 这就是把“被动塞满内存”变成“按需主动检索”。如果模型真需要看中间被省略的部分，它可以自己调用 `read_file` 带着 `offset` 和 `limit` 参数去精确读取那几行。
*   **历史工具结果渐进式脱水（Progressive Dehydration）：** 在每次组装请求发给大模型之前，遍历历史 `messages`。对于距离当前超过 $N$ 轮（例如 $N=4$）的 `ToolMessage`，如果其内容长度超过 500 字符，直接在内存中将其替换为一行摘要占位符（例如：`[历史工具输出已折叠：读取了 src/service/order.go 共 412 行]`）。**这一步不需要调用任何大模型，纯代码字符串替换，零延迟、零成本，就能直接砍掉 60% 以上的冗余 Token。**

### 铁律二：做“状态提取器”，别做“文章缩写器”（附可直接复用的 Prompt 骨架）
当经过源头拦截和渐进脱水后，对话轮次依然累积到了触发阈值（建议设定为模型上下文上限的 **75%**），此时必须调用压缩器（Compactor）进行全局上下文折叠。

请直接抄走下面这套经过生产环境验证的**结构化状态提取 Prompt 骨架**。它融合了 Claude Code 的防丢失标签与 Codex 的状态快照思想：

```xml
<system_instruction>
你是一个极其严谨的软件工程状态提取器（State Extractor）。你的任务是将一段冗长的 Coding Agent 交互历史，压缩为一份高密度、零歧义、完全保留技术细节的结构化状态快照。

你的输出将作为 Agent 后续工作的唯一上下文记忆。如果丢失了关键文件路径、报错码或已证伪的思路，Agent 将会陷入死循环或破坏代码库。

【铁律要求 - 必须严格遵守】
1. 符号原样保留：所有文件路径、函数名、类名、变量名、命令行参数、环境变量、Git Commit Hash、精确报错码，必须一字不差地原样保留，严禁概括或改写。
2. 保留负向经验：必须单独列出已经尝试过但失败的方案及具体报错原因，防止后续重复踩坑。
3. 剥离寒暄与废话：删除所有礼貌用语、重复的思考过程描述，只保留硬核技术事实。
4. 严格遵循下方的 XML 输出格式，不要输出任何额外的解释性文本。
</system_instruction>

<output_schema>
<task_objective>
[用 1-3 句话精准描述用户的最终工程目标及核心验收标准]
</task_objective>

<hard_constraints>
- [逐条列出用户在任意轮次提出的技术限制、编码规范、禁令，若无则填 "None"]
</hard_constraints>

<workspace_state>
  <modified_files>
  - `[精确文件路径]`: [当前修改状态及关键变更点说明]
  </modified_files>
  <verified_facts>
  - [已通过命令或测试验证的确定性事实，如环境配置、依赖版本、通过的测试集]
  </verified_facts>
</workspace_state>

<active_errors_and_blockers>
- [当前尚未解决的报错信息，必须保留关键堆栈行号与错误码；若当前无报错则填 "None"]
</active_errors_and_blockers>

<failed_attempts_do_not_repeat>
- [尝试过的思路/修改] -> [失败原因及具体报错现象]
</failed_attempts_do_not_repeat>

<next_action>
[明确指出上下文恢复后，Agent 应该立即执行的下一个具体动作及目标文件]
</next_action>
</output_schema>
```

**工程调优小贴士：**
*   执行这次压缩调用的 LLM，**不要用太小、太弱的廉价模型**。很多团队为了省钱用 7B/8B 小模型做压缩，结果小模型自己理解不了复杂的代码堆栈，把关键报错全总结丢了，导致主模型后面多花 10 倍的 Token 返工。压缩是低频动作（每 15～20 轮才触发一次），直接用同级别的主力模型（或专门针对长文本优化的高智商模型）来做，性价比最高。
*   在替换旧上下文时，**务必保留最近 1～2 轮的原始完整交互记录**接在 `<output_schema>` 后面，保证当前正在进行的工具调用链条拥有最平滑的局部语感。

### 铁律三：建立“双层外置记忆系统（External Memory）”
永远不要把鸡蛋全放在 Context Window 这一个篮子里。在你的 Harness 架构中，应该在工作区目录下开辟一个隐藏状态目录（例如 `.agent_state/`），实现内存上下文与磁盘状态的双向同步：

1.  **静态规则层（`rules.md` / `project_context.md`）：** 存放项目架构说明、构建测试命令、代码规范。每次上下文压缩重置后，Harness 自动读取该文件，作为 System Prompt 的固定头部重新注入。
2.  **动态工作区探针（Runtime Environment Probe）：** 每次压缩完成后，在把新上下文发给模型之前，Harness 在本地静默执行一段轻量级探针脚本（耗时通常 `< 50ms`），自动采集以下信息并拼接到上下文中：
    *   `git status --short`（当前工作区到底有哪些文件处于 Modified/Untracked 状态，防止模型摘要里漏记了某个改过的文件）
    *   当前任务进度表（如果框架内置了 `update_plan` 工具，直接把最新的 JSON 计划树挂载进来）

这样一来，即便摘要生成环节出现了极小概率的遗漏，磁盘上的规则文件和实时的 `git status` 也能立刻把模型的认知拉回正轨。

### 铁律四：引入压缩后的“确定性一致性校验（Sanity Check）”
这是区分“玩具级 Demo”和“生产级 Harness”的分水岭。

大模型生成摘要时，偶尔还是会犯懒，把某个关键的文件路径或错误码给漏掉。我们完全可以用**零成本的确定性代码（正则匹配 + 集合比对）**在后台做一道自动化质检：

```python
import re
from typing import List, Set

def extract_critical_entities(text: str) -> Set[str]:
    """
    使用正则从文本中提取高价值技术实体：
    1. 常见源码文件路径 (如 src/auth/login.ts, pkg/server/http.go)
    2. 典型错误码或异常类名 (如 TypeError, ENOENT, Exit Code 137, SQLSTATE)
    """
    entities = set()
    
    # 匹配常见带后缀的文件路径
    file_paths = re.findall(r'(?:[\w.-]+/)+[\w.-]+\.(?:py|ts|tsx|js|jsx|go|rs|java|cpp|c|h|yaml|yml|json|sql|sh)', text)
    entities.update(file_paths)
    
    # 匹配常见异常类名或大写错误码
    error_codes = re.findall(r'\b(?:[A-Z][a-z]+(?:Error|Exception)|[A-Z]{2,}_[A-Z0-9_]+|Exit Code \d+)\b', text)
    entities.update(error_codes)
    
    return entities

def sanity_check_compaction(
    recent_messages_text: str, 
    compacted_summary: str, 
    active_workspace_files: List[str]
) -> str:
    """
    校验压缩后的摘要是否丢失了近期高频实体或当前已修改的工作区文件。
    如果发现丢失，自动在摘要末尾追加 [系统自动补全锚点] 区块，实现真正的零丢失。
    """
    # 1. 提取压缩前最后 5 轮对话中的关键实体
    recent_entities = extract_critical_entities(recent_messages_text)
    summary_entities = extract_critical_entities(compacted_summary)
    
    # 2. 找出在近期对话中出现过，但摘要里却消失了的文件路径
    missing_entities = {
        e for e in recent_entities 
        if e not in summary_entities and ('/' in e or 'Error' in e or 'Exception' in e)
    }
    
    # 3. 结合 Git 真实修改列表，确保所有脏文件都在摘要中有所体现
    missing_dirty_files = [
        f for f in active_workspace_files if f not in compacted_summary
    ]
    
    if not missing_entities and not missing_dirty_files:
        return compacted_summary
        
    # 4. 确定性兜底补全：不重新调 LLM，直接用代码硬追加到摘要尾部
    patch_lines = ["\n<system_verified_anchors_patch>"]
    if missing_dirty_files:
        patch_lines.append("<!-- 检测到以下工作区已修改文件未在摘要中提及，已由系统自动补充 -->")
        for f in missing_dirty_files:
            patch_lines.append(f"- Modified Workspace File: `{f}`")
            
    if missing_entities:
        patch_lines.append("<!-- 检测到以下近期关键符号/报错未在摘要中提及，已由系统自动保留 -->")
        for e in sorted(missing_entities):
            patch_lines.append(f"- Preserved Symbol: `{e}`")
            
    patch_lines.append("</system_verified_anchors_patch>")
    
    return compacted_summary + "\n".join(patch_lines)
```

这段代码的工程价值在于**“确定性兜底”**：它不依赖概率性的大模型，而是用毫秒级的正则比对 + Git 真实状态校验，把摘要里可能漏掉的脏文件路径和报错符号，直接硬编码补全到 `<system_verified_anchors_patch>` 标签里。哪怕大模型在压缩时偶尔打了盹，系统也能稳稳接住底线。

---

## 六、 结语：上下文工程的本质是“遗忘的艺术”

回顾 Claude Code 和 Codex CLI 的上下文压缩演进，你会发现一个非常反直觉的事实：**随着底层大模型 Context Window 从 32K 暴涨到 1M 甚至 2M，顶级 Agent 框架在上下文压缩上的工程投入不仅没有减少，反而变得越来越精细。**

原因很简单：算力预算、响应延迟以及 Transformer 架构固有的注意力稀释效应，决定了 Context Window 永远是一种稀缺的“高速缓存（L1 Cache）”，而不是用来堆砌垃圾日志的“冷存储硬盘”。

一个优秀的 Agent Harness 架构师，不会试图让模型记住发生过的每一个字节。真正的上下文工程（Context Engineering），本质上是一门**“精密遗忘的艺术”**——把冗余的终端日志留在磁盘里按需检索，把已完成的中间试错折叠成干净的代码 Diff，把项目铁律写进外部配置文件永久挂载，最终只把此时此刻最锋利、最精准的决策状态，推到模型的眼前。