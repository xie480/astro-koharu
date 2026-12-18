---
link: 'skydive-freefall'
title: '从 Skydive 到 Freefall：桌面 Agent 是怎么边听边动的？'
date: '2026-12-18 23:47:00'
description: '从滚动文档、搜索关键词和中途喊停三个场景，拆解 Freefall v0.3.0 的快速指令、流式规划与 Live 并发管线，区分首动作响应和整项任务耗时。'
tags:
  - 桌面 Agent
  - Freefall
  - Skydive
  - Computer Use
categories:
  - 技术笔记
keywords:
  - OpenAI Skydive
  - Freefall
  - 桌面 Agent
  - macOS
  - 流式规划
  - Live 模式
  - 动作延迟
draft: false
---

# 从 Skydive 到 Freefall：桌面 Agent 是怎么边听边动的？

2026 年 12 月 14 日，OpenAI 发布了 [Skydive](https://openai.com/index/meet-skydive/)。在 ChatGPT 的 macOS 应用里，它展示了一种和过去完全不同的桌面操控节奏：屏幕画面和语音不再等一轮结束再截一张图送给模型，而是持续流向模型；动作还在执行时，系统依然在看、在听，中途随时可以改方向。配套的[安全说明](https://deploymentsafety.openai.com/gpt-6-1-terra/skydive)也提了一句，为了扛住这种实时动作，团队重写了执行连接和安全机制。

公告抛出了两组口径截然不同的数字。第一组测的是单段动作反应：同样用 GPT-6.1 Terra 模型，Skydive 的 Default 档和 Fastest 档从看到画面变化到点下去，分别比既有 ChatGPT Computer Use 的 GPT-6.1 Terra Fast 档快 17× 和 26×。第二组跑的是任务级基准 OSWorld 2.1：官方报告完成耗时大概是 2 分钟对 11 分钟，准确率相近。前者卡的是观察到点击这一小段，后者算的是整项任务跑完，别把 26× 当成做完整件事也快 26 倍，更别拿这两组数字去和开源项目直接比跑分。

看完发布会，我脑子里最先冒出来的工程疑问其实挺朴素：大家调用的都是大模型，凭什么有的桌面 Agent 能在人还没说完话时就动起来，有的却永远卡在截图、思考、点击、再截图的循环里？OpenAI 没公开 Skydive 的模块拆分、队列、协议或帧率，我们没法从任何第三方代码里去猜它内部怎么写。好在开源项目 [Freefall](https://github.com/walidboulanouar/freefall/tree/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a) 把桌面 Agent 的延迟拆解摊在了明面上。

这篇拆解固定看 Freefall v0.3.0，提交号是 `8fc22dd`，重点落在它的原生 macOS Swift 客户端和 Python Brain。先把边界交代清楚：Freefall 跟 Skydive 没关系，既不是开源平替，也不是同一套代码。下面用来讲逻辑的三个场景只是帮着顺清代码路径，我没在实体 Mac 上重跑过交互基准，所有毫秒数都来自官方公告或者项目维护者公开的基准文档。

翻完代码，你会发现 Freefall 压低延迟的思路并不花哨。它没指望换个更猛的模型硬顶，而是干脆承认不同动作压根不该挤在一条流水线上。于是系统分出了三条各自独立的路径：确定性极强的老熟人命令，直接绕过 Planner；真得看懂屏幕再动手的复合任务，就把看图、吐字、查风险、发动作在时间上错开叠起来；真要在同一个会话里边听、边看、边改主意，才另开一套持续运行的 Live 并发管线。这三条路是按场景各走各的，别把它们看成同一个模式的三个步骤。

![固定命令可走规则匹配，复杂任务按轮规划，实时对话使用 Live 并发收发。](./assets/skydive-freefall/01-routes.svg)

## 公共骨架：Swift 负责看和点，Brain 负责想和管

顺着场景往下看之前，得先摸清 Freefall 把系统切成了哪两半。在 macOS 主线上，一边是原生 Swift 客户端，一边是 Python Brain，每次会话靠一条本地 WebSocket 牵着线，本地部署默认只监听回环地址。

```text
                                本地 WebSocket
原生桌面客户端  ── 带时间戳的 JPEG / 音频 / 元素表 ──> Python Brain
抓屏、麦克风、  <── 动作、语音/文字、指向、确认请求 ── 理解意图、路由、规划、
系统输入、Overlay   ── 动作回执、更新的画面 ─────────> 检查、任务状态
                                                      │
                                     可选：STT / Planner / Decider / Live 后端

```

这么切挺符合直觉。抓屏、收音、往操作系统里注入键鼠事件、画悬浮层，全得贴着 macOS 原生 API 走；路由、解析模型输出流、风控门控、维护任务状态机，放在 Python 里改起来快得多。按 [protocol/README.md](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/protocol/README.md) 的规矩，控制消息、状态和执行结果走 JSON，图片和音频这类二进制数据前面拼一个 13 字节的头，用来装时间戳和帧元数据。别小看这个小包头，屏幕画面和麦克风音频挤在同一条 WebSocket 上往后端跑，没有干净的时间戳和类型标记，后面想把某一段语音和当时屏幕上的画面严丝合缝对上，或者在动作发出后精准挑出变化之后的新帧，代码很快就会写得一团糟。

聊到本地 WebSocket，很容易顺嘴误会成数据完全不出本机。代码里其实没这回事。本地 Brain 只代表客户端和调度进程之间在本机通信，音频和截图到底会不会飞到云端，全看你走哪条路径、配了哪些后端。STT、Planner、Decider 还是 Live 后端，只要挂的是外部 API，媒体或者转出来的文字该发还是得发。

先看客户端怎么当眼睛。`ScreenCapturer` 走的是 macOS 的 ScreenCaptureKit，抓到屏幕画面后按配置尺寸缩小，代码在 [Capture.swift](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources/FreefallClient/Capture.swift%23L585-L642)。帧抓下来并没有每次都往 Brain 硬塞，中间拦着一层 [FrameGate](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources/FreefallClient/FrameGate.swift%23L12-L56)。它会拿灰度抽样格跟上一张基线帧比一比，看看画面变没变、大概变在哪一片。屏幕静止的时候，它压根不重复推废帧，只留必要的心跳。你可以想象一下，用户在读一篇文档，十分钟没动鼠标，要是抓屏回调每秒六十次原封不动往 Python 进程里倒 JPEG，光编解码和序列化就能把笔记本风扇吹起飞。这里还有个很容易被写歪的细节：就算标出了变化区域元数据，客户端发出去的通常还是完整 JPEG，不是视频编码那种逐像素差分流。后面取景和做坐标映射都得认准这一帧带过来的几何信息，不然分辨率一换或者窗口一拖，鼠标准点偏。

光看像素还是太瞎。操作系统自己其实清楚界面上摆着哪些按钮、输入框和标签。Swift 客户端在 [ClientSession.swift](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources/FreefallClient/ClientSession.swift%23L1291-L1335) 里会调 macOS 的 Accessibility API，也就是常说的 AX，把可访问控件的角色、标签、位置打包成元素表，和对应画面配成对送过去。轮到模型出手的时候，Brain 能把图和元素表一块递过去。像原生文档工具、访达或者规范的网页表单，只要目标控件能用元素引用指出来，就省得视觉模型每次苦哈哈猜像素坐标。当然 AX 也有瞎的时候，遇到自绘菜单、游戏画布或者控件树写得稀烂的应用，最后还是得靠眼睛看图。至于 Private 模式，它把抓屏和元素查询锁在绑定的目标应用进程里，但协议和代码都没敢打包票说截图里的敏感信息会自动隐身，安全输入框和被遮挡区域的处理终究是产品边界，变不出魔法。

画面和元素表穿过 WebSocket 钻进 Python Brain，会先躺进环形缓冲区 [FrameRing](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/capture/ring.py)。Brain 随时能摸出最新一帧、等某个特定时间戳的帧，或者动作发出去后蹲在那里等画面变一下。这种带时间戳的短历史缓冲，让客户端抓屏和 Brain 调度彻底解了耦，谁也不用因为对方慢半拍就把自己卡住。

![FrameGate 跳过静止画面。窗口变化时发送完整 JPEG 和变化区域信息，Brain 从 FrameRing 取近帧。](./assets/skydive-freefall/02-frames.svg)

控制面上还有个很干净的职责切分：Planner 负责看图读任务、吐出下一步或一整串动作；Decider 定义在 [decide/base.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/decide/base.py)，专干狭义的判断题，比如这一步成没成、老计划是不是废了、这个动作风险高不高。Decider 背后既可能是远程决策接口或结构化输出模型，也可以干脆是本地启发式规则，所以千万别把它想成每点一下鼠标都得多烧两次大模型。不管指令是哪路神仙吐出来的，最后真正动键盘鼠标的都是客户端执行器，模型吐出来的文字从来不会直接拿去执行。

## 场景一：往下滚——确定性快速通道

设想你正在看一篇长文档，顺口说了句往下滚。放在老派回合制 Agent 里，哪怕任务简单到只剩滚轮动一下，照样得走完一套全套礼仪：等你讲完、转成字、截屏、把图和话打包甩给视觉模型、等模型想完吐出指令，最后客户端才滚一下。真正干活也就几毫秒，大头全耗在请大模型确认你要不要往下滚上了。更要命的是这种高频微操作，用户一天要说几十回，每次都干等一秒多，谁用谁抓狂。

Freefall 的第一条路径就是专治这种大炮打蚊子的。代码里的语法示例是英文的 `scroll down`。先打个预防针：中文只是我写这篇文章用的语言，仓库里这套有限语法并不能保证你说中文也一定能命中同样的快车道。

沿着源码一路顺下去，入口链条一眼就能看穿：`Session.start() → instant.match() → start_instant() → run_instant() → instant.plan() → Brain.raw()`。

```text
用户输入（如 "scroll down"）
  │
  ▼
Session.start()          [适用条件判断]
  │
  ├─ 命中有限语法 ──> instant.match() ──> start_instant() / run_instant()
  │                                            │
  │                                            ▼
  │                                      instant.plan() 生成规范动作
  │                                            │
  │                                            ▼
  │                                      Brain.raw() ──> 观察、模式与安全检查 ──> 客户端执行并回执
  │
  └─ 未命中 / 不适用 ──> 进入普通 Planner 规划路径

```

打开 [session.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/session.py%23L1089-L1139)，`Session.start()` 在条件合适时会先把文本递给 [instant.match()](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/instant.py%23L190-L366)。碰到 `scroll down` 以及部分标签页切换、缩放指令，只要撞上了白名单语法，流程立马拐进 [start_instant() / run_instant()](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/session.py%23L1316-L1371)，由 `instant.plan()` 直接拼出规范动作，再通过 `Brain.raw()` 扔进执行通道。有些快捷方式会先瞧一眼前台或目标应用对不对，免得本来想切浏览器标签页，结果当前焦点在终端里，盲发快捷键直接把人家命令行给弄乱了；滚动动作也能跟着当前指针位置走。所以它远算不上什么放之四海而皆准的万能宏，某些任务启动方式干脆就不会拐进这条分支。

讲到这种快车道，有两个地方特别容易吹过头。头一个，不问 Planner 只省掉了规划模型请求和第一条动作生成，不代表免转写。只要你是动嘴发指令，前面的录音、端点检测和语音转写照样可能先跑一遍，音频也照样可能发去你配的转写后端。第二个，走快车道不代表跳过风控。顺着 `Brain.raw()` 往下走，系统照旧得拿到有效观察、过一遍模式限制和安全门，等客户端真执行完吐回回执。要是语法没撞上，或者话里带着得动脑筋的条件，比如往下滚到看见表格为止，它就会老老实实退回下一节的普通规划路线。

说白了，Freefall 把固定命令语法和开放自然语言理解彻底分了家。很多团队写桌面 Agent 时，习惯把用户吐出的每个字都塞给 LLM 走一遍，结果最常用的高频小动作反而卡得最让人烦躁。快速通道谈不上多聪明，但它特别诚实：能用规则秒掉的活儿，就别去打扰大模型了。

## 场景二：在文档里搜索 Freefall——让生成、检查与执行部分重叠

接下来换个没法靠正则蒙混过关的活儿。假设文档应用已经开着，界面暴露了能用的搜索框，你说：在文档里搜索 Freefall。这回系统得先认清界面长啥样、搜索框在哪、该先点还是直接打字、打完要不要敲回车，最后还得瞟一眼搜索结果到底出没出来。我们拿这个例子把链路串一遍，但没说模型每次都会吐出分毫不差的一套动作。

按老办法跑，每一步都得排排坐等前一步彻底咽气：传完图、等模型把整段计划想完吐干净、统一做风控评估、执行第一步、等软件响应、再截新图。哪怕模型生成第一行只要几百毫秒，后面的解释或者多余动作拖了两秒，整只鼠标也得陪着在半空中干等两秒。Freefall 的第二条路虽然还是一轮一轮调 Planner，但它死活不肯干等模型把整份计划写完才动第一根手指。

先看这一轮到底喂给了模型什么料。在 [Brain._turn()](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/brain/loop.py%23L1706-L1775) 里，Brain 从 `FrameRing` 捞出近帧，配上对应的 AX 元素表，再把用户任务、已经确认执行过的动作和上一轮反馈一股脑拼起来，调用 `[invalid URL](...)`。这里得把话说死：普通模式压根不是把实时视频流持续灌给 Planner。默认主轮只抽 1 张近帧，偶尔多附带一两张，本质上还是按轮次看静态快照。

真正把等待叠起来的地方，在模型开始往外流式吐字那一刻。Planner 按 [commands.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/commands.py) 定好的行语法，一行一行往外蹦指令。到 [loop.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/brain/loop.py%23L1796-L1950) 里，Brain 拿 `LineParser` 兜着字符流。它不会傻到刚拿到第一个 token 就往屏幕上瞎戳，半个坐标哪能执行啊；而是等到凑齐完整的一行命令，确认参数齐活了，立刻给这条动作起个风险评估任务丢进队列，后面的 Dispatcher 再按死顺序一条条往外派。

```text
模型流式输出:  [第 1 行: 点搜索框] ── [第 2 行: 输入 Freefall] ── [第 3 行: 回车]
LineParser:           └─ 完整行入队         └─ 完整行入队            └─ 完整行入队
风控评估任务:            ├─ 异步检查           ├─ 异步检查              ├─ 异步检查
Dispatcher 顺序执行:        └─ 最终检查→执行     (等前一步回执) → 执行    (等前一步回执) → 执行

```

这么一排，模型还在慢悠悠吐第二行输入 Freefall 时，第一行点搜索框可能已经进风控评估甚至准备好了。不过话得说回来，异步重叠绝不代表能乱序并发。桌面操作前后咬得死紧，搜索框还没拿到焦点，把 Freefall 敲下去多半会直接写进正文甚至触发一堆莫名其妙的快捷键。所以 Dispatcher 必须保住先后顺序，部分检查还是得在真发下去之前收尾。一旦模型流半道被拒或者断了，依赖前面那步的后续命令得立马作废，不能头铁继续往下敲。

![以搜索为例，完整命令逐行交给风控。派发顺序固定，输入前要等点击的回执。](./assets/skydive-freefall/03-overlap.svg)

落实到点搜索框这个动作上，代码里有两条截然不同的落点。运气好拿到无障碍元素引用时，Swift 客户端真动手前会再读一次 AX 元素，确认它还是原来那个控件，不用干信半秒前的老坐标。这种执行前重查特别值钱：就算页面刚好微调了几十像素，只要控件本身没变，操作依然能稳稳命中。碰到某些普通文本框上的单行输入，还能顺手走 [gate.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/safety/gate.py%23L1837-L2099) 里的本地快速风险检查，省掉一次远程判断。别误会，元素操作一样得过风控，只不过低风险单行输入有时能走本地快检，碰到敏感条件或者需要最终把关，照样得停下来。

要是碰上没暴露 AX 节点的自绘控件，那就只能退回像素点击了。像素点击最怕遇到旧坐标过期：Planner 盯着的是半秒前的老画面，等你生成完、查完风控真准备按下去，页面没准刚弹了个广告条，或者窗口顺手滚了两行，原本那个位置现在正好压在删除按钮上。[WireSink](https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/dispatch.py) 在必要时会比对目标点附近的像素变化和帧几何信息，底图对不上就判定坐标失效，绝不闭着眼盲点。这里的取舍很清楚：宁可多花一次校验放弃这次点击、回头重看新画面，也不拿错位误点去赌运气。但也别以讹传讹写成所有像素点击都固定多等 400 ms，真花多少时间得看配了啥检查策略、要不要走远程判断。

![搜索框下移后，重查 AX 引用能定位新位置。旧像素坐标若校验失败，就放弃点击。](./assets/skydive-freefall/04-target.svg)

动作真落到 macOS 上，客户端会给回一条回执。可在 Freefall 的词典里，回执和成功压根不是一码事。回执顶多证明系统执行层把鼠标事件发出去了，至于搜索框到底开没开、结果出没出，还得靠新帧说了算。Brain 在 [loop.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/brain/loop.py%23L2035-L2278) 里养着观察任务，专门盯动作完事后的新画面和元素表。要是变化不对劲就重新规划，哪怕模型嘴里自己吐了个 `done`，也不能全信。

边做边看马上会撞上一个烦心事：如果文档里嵌着加载圈、动图或者轮播横幅，画面每秒都在动，观察器岂不是要疯了一样不断重规划？重规划 watcher 在这儿做了个挺务实的妥协：它会尽量跳过已知动画区域里、且元素表压根没变的画面刷新，免得被噪音折腾死。但反过来，如果屏幕另一个角落突然蹦出个新弹窗，或者元素树变了，那就绝不能装看不见，必须重审手头计划。这种局部去噪加上全局兜底的设计，比一刀切关掉画面监测稳妥得多。

流式生成直接怼上真实桌面，还得吞下一笔聊天机器人不用操心的账：万一断线重连或者触发重试怎么办？聊天框把同一句话刷两遍，最多让用户皱一下眉；桌面 Agent 把同一行命令重放一遍，那可是点两下、删两行、提交两次订单。为了堵住这个坑，Freefall 写了 [StreamGuard](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/brain/stream_guard.py)，拿偏移量和尝试编号给 `Delta` 片段去重、暂存乱序包，并在重试时核对前缀。一旦重试吐出来的前半截跟已经产生副作用的那段对不上，当机立断停手看新帧，死也不能把两份打架的计划拼一块儿。同时客户端和会话层也会给每个动作发 ID 追回执，见 [ClientSession.swift](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources/FreefallClient/ClientSession.swift%23L1330-L1388)。但咱们聊工程得讲常识：不带位置信息的普通字符串流没这层去重保证；真要是动作已经发给系统、偏偏回执半道丢了，没有任何框架能凭空变出绝对的 exactly-once 或者事务回滚。

## 场景三：等等，先别点，换个词——Live 是一条持续的并发管线

要是你话说一半突然改口：等等，先别点，换个词。这时候前两条路都显得木讷。快速通道只认死理；普通规划路线就算把生成、风控、执行错开叠起来，骨子里还是交完一句话再跑一轮。真想在同一个会话里边听你说话、边盯着屏幕、随时能喊停，就得切到第三条路。

翻 Live 代码前，得先把仓库里三种很容易搅和到一起的提前启动捋顺，免得把不同入口的能力张冠李戴：

| 路径 | 何时可以开始 | 此处“实时”指什么 |
| --- | --- | --- |
| 桌面按住说话 | 可在说话停顿中开始转写；这条按键链路通常仍等松键后才把文本交给任务入口 | 让 STT 与等待松键重叠，不是默认在说话时就执行动作 |
| Python CLI `VoicePipeline` | 合适的部分转写被判定是在对助手说话时，可通过 `on_intent` 提前交给 Brain；完整转写随后进入任务上下文 | 部分语音结果提前触发规划，仍有独立的 STT 和意图判断 |
| macOS Live 预览 | 实时模型会话保持连接，可在连续接收音视频期间返回工具调用 | 音频、画面、模型事件并发流动，不要求用户每句话都松开按键 |

顺着源码看，这仨的界线其实一清二楚。桌面按住说话里挂的提前转写 [EarlyTranscriber](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/audio/early.py%23L55-L184)，默认把静默门槛卡在 250 ms，停顿那么一下就先把快照送去转写，见 [[invalid URL]](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/session.py%23L610-L668)。要是你喘口气接着说，早先那份快照多半就作废了，老老实实退回完整录音重转。况且这套机制得看策略开没开，不是换个语音后端就自动白给。Python CLI 里的 `VoicePipeline` 在 [cli.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/cli.py%23L1127-L1172)，完全是另一摊实现：它靠部分转写判断你是不是在跟助手说话，命中了就通过 `on_intent` 提前通知 Brain，完整转写随后补进上下文。别拿 CLI 的行为去推论 macOS 桌面端默认就能边说边干。顺手再避个坑，有些命令行里的 `--live` 参数纯粹是用来取消 dry-run、动真格执行的，跟这里讲的 Live 实时会话八竿子打不着。

真正的 Live 预览见 [README#live-mode-preview](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/README.md%23live-mode-preview)，直接改成了长连接双工玩法。[LiveAgent.start()](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/live/agent.py%23L318-L423) 连上实时后端后，并排拉起三个互不阻塞的异步循环：

```text
麦克风 PCM 音频 ──> _audio() ──(有界队列，满则丢弃新片段)──┐
                                                             ▼
新屏幕帧差异检测 ──> _frames() ──(按后端与活动状态限速)───> 实时模型后端
                                                             │
工具调用 / 语音 / 打断 <── _events() <──(模型事件流)─────────┘
      │
      ├─ find   ──> 最近元素表 / 必要时视觉定位
      ├─ act    ──> 同一安全门 ──> 会话动作互斥入口 ──> 客户端执行
      ├─ check  ──> 狭义判断交给 Decider
      └─ task   ──> 委托普通 Planner 跑较长步骤

```

`_audio()` 专门把麦克风里的 PCM 音频往后端送。这儿的设计特别有实时系统的脾气：入队绝不卡死客户端收音，队列一满，宁可扔掉新进来的音频片段，也不把陈年旧音频越攒越厚。实时聊天抢的是当下那一秒，听着三秒前的残音回话，比偶尔漏半拍糟心多了；要是硬保每包必达，网络一抖延迟就会滚雪球一样越攒越大，最后彻底没法对话。

`_frames()` 负责紧盯画面变化并卡着节奏送帧。持续抓屏不等于把 60 fps 的全屏视频生吞活剥传上云。它会先做差异检测，再看后端类型和当前是不是活跃交互状态来动态限速，永远挑最新帧。v0.3.0 的默认配置见 [config.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/config.py%23L267)，默认接的是 Gemini Live。翻开 [gemini.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/live/gemini.py%23L51-L117) 能看到，活动状态下发送上限大概卡在 1 fps 量级，闲着的时候还会继续降频，部分后端遇到小变动也能只发裁剪图。所以别随手写成固定每秒推 1 帧，更别脑补成 60 fps 直播。桌面软件的节奏本来就跟打游戏不一样，大半时间根本不需要每秒几十帧地烧带宽和 token。

`_events()` 则专门接住后端吐回来的语音、文字、工具调用和打断信号，代码在 [agent.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/live/agent.py%23L450-L595)。比较讨巧的是，Live 模式没傻乎乎重写第二套执行和安全框架，而是把老家底包成了四个工具：

* `find`：优先翻最近的 AX 元素表找控件，实在找不着再走 [resolve.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/live/resolve.py%23L349) 做视觉定位；
* `act`：老老实实穿过和普通路径同一道安全门再去点，不因为换了实时模型就开后门；
* `check`：把干完了没、画面对不对这类小判断甩给 Decider；
* `task`：真碰到长步骤复杂活儿，反手委派回普通 Planner 去拆。

这套复用思路相当老辣。实时语音模型长项在于反应快、能随时插话，真让它独自扛下多步精密桌面规划既费劲又没必要，更不能放它绕开安全门。收发虽然并发，鼠标可只有一只，[session.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/session.py%23L1551-L1598) 里死守着会话级动作互斥入口，防的就是一边听一边乱点。你总不想看到模型刚刚还在跑上一句委派的 `task`，新插进来的一句又顺手抢过光标去点别的按钮吧。

回到那句喊停的话。在 Live 里，打断可能来自后端听出来的语音抢占，也可能是你本地摁了 Esc 或又发了新指令。系统收到信号会取消还没跑完的工具调用，掐断队列里排着队的回复语音，拦住后面的动作不往下发。当然代码也没法包票每个后端都能在你吐出第一个音节时瞬间刹车。更硬的底线在于：可打断不等于能回滚。异步协程在等待点一掐就停，可要是一记物理点击已经顺着系统 API 交给了 macOS，哪有取消键能把那一下点击吸回来？聊桌面 Agent，稳妥的说法永远是停住后续动作，不是所有操作都能安全撤回。

![Live 收到打断信号后可停止后续派发并清空排队语音，已交给系统的点击无法撤回。](./assets/skydive-freefall/05-interrupt.svg)

顺带把 v0.3.0 的两块边界挑明。头一块，仓库里确实躺着 OpenAI Realtime 适配器，但这个版本的 [README](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/README.md%23live-mode-preview) 说得很坦白，当时还没在正式 Live API 上跑过验证；有文件不等于能顺畅上生产，也不代表随便拿个视觉模型就能玩双工实时。第二块，Windows 和 Linux 客户端在 v0.3.0 还是预览版，像 [clients/windows/README.md](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/clients/windows/README.md) 走的是另一套原生抓屏和 UI Automation 路子，别把 macOS Swift 客户端的按住说话、Live 预览和交互成熟度一股脑平移过去。

## 用正确的钟看速度：哪些毫秒是真实的，哪些是台架的

聊延迟不先对齐表盘起点，所有毫秒数都容易变味。把 OpenAI 公告、Freefall README 和 `[invalid URL]` 原表摆一块儿，就能一眼分清各自量的到底是什么东西。

| 数据来源 | 实验条件与计时口径 | 公开数值 | 能支持的结论 |
| --- | --- | --- | --- |
| OpenAI Skydive 公告 | 同模型 GPT-6.1 Terra 对比既有 ChatGPT Computer Use Fast 档，观察变化到点击响应 | 17× Default / 26× Fastest | 官方指定对照与测量窗口内的单段响应加速 |
| OpenAI OSWorld 2.1 | 任务级基准，官方称准确率相近 | 约 2 分钟 vs. 11 分钟 | 官方报告的任务耗时差异；不是与 Freefall 的对比 |
| Freefall README 按住说话 | 模拟 App，M1 Pro，每场景 20 次，代入实测模型与决策延迟，不含 STT，从松键到首动作回执 p50 | 滚动 24 ms / 元素输入 1,232 ms / 像素点击 1,678 ms | 不同路径承担的 Planner 与风控等待差异 |
| Freefall [invalid URL] 原表 | 同组实验，从录音最后一个有声时刻计时到首动作回执 p50 / p95 | 滚动 6 / 14 ms；元素输入 1,194 / 1,370 ms；像素点击 1,660 / 1,796 ms | 与 README 起点不同，不能混用 |
| Freefall 动画干扰模拟 | Search 场景存在持续动画干扰 | 每轮发图 6.8 → 5.4；完成耗时 p50 3,064 → 3,056 ms | 减少无效发图首先省负载，未必等比例提速 |

这张表里有三个坑特别容易踩。

第一，Freefall 这组数不是每回都真去戳云端大模型。翻开 [README#latency](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/README.md%23latency)、[BENCHMARKS.md](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/BENCHMARKS.md%23push-to-talk-freefalls-own-time-and-with-a-real-models-timings) 和原始 JSON [speed-release-measured-model.json](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/benchmarks/speed-release-measured-model.json)，里面用的是模拟 App 来回回执、刷画面，再用替身往里塞了实测的模型耗时参数：Planner 首 token 大约 1.2 秒，安全决策大约 0.4 秒带点抖动。README 上还另有一列 23 ms 的滚动成绩，那是即时模型响应条件下的数，反正滚动压根不问 Planner，两列贴得很近。无论哪一列，这些数字全不含真实语音转写时间，不是 Live 模式的实测，也不是真实桌面任务端到端跑完的总耗时。看台架数据时顺手扫一眼 p95 也很有必要，它能帮你看出尾延迟抖不抖，但别指望它直接预测你家里 Wi-Fi 或者任意第三方软件的表现。

第二，留心 `[invalid URL]` 原表为啥总比 README 少那么几十毫秒。原表打从录音里最后一个有声时刻就摁下了秒表，README 则是等手指松开快捷键才开始走表。说完最后一个字到松开按键之间本来就空着一小段停顿。光扫数字不看表头，很容易错觉 6 ms 比 24 ms 快四倍，甚至在某些行看到负的 endpoint 数值时，真以为系统在人说完前就把活干完了。

第三，动画干扰模拟泼了盆挺清醒的冷水：Search 场景跳过动画区域的无效刷新后，每轮发给模型的图确实从 6.8 张降到了 5.4 张，可任务完成耗时 p50 只从 3,064 ms 挪到了 3,056 ms。少传图帮网络和模型喘了口气，但只要真正的瓶颈还卡在关键路径的推理和风控等待上，整件事就不可能跟着发图数量等比例变快。

自己写桌面 Agent 想测速度时，别死盯着一个糊里糊涂的端到端毫秒数。倒是可以抄一下 Freefall 在 [clock.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/clock.py%23L51-L79) 里拆诊断时钟的手法，把观察、传输、推理、成型、派发、应用响应、反馈全分开记账。落到动手测，找个没敏感数据的本地编辑器或测试页，把滚动、明确 AX 控件、纯像素目标分成三组；卡死同一台机器、同一版应用、同一种后端模式、是不是热启动以及算不算 STT，在同一条起跑线上对比普通模式和 Live 模式。至少掐住四个肉眼好认的点：松开按键、屏幕头一回给反馈、首动作拿回回执、应用状态验明正身。失败样本全留着，顺手专门试一把说到一半叫停到底还会不会继续点下去。这么测确实没发布会大屏燃，但干工程心里踏实多了，也省得把自个儿的小实验硬说成跟 Skydive 的官方跑分对垒。

## 把等待拆开之后

兜了一大圈，还是回头看最开始的疑问：为什么有的桌面 Agent 动起来利索得像边听边做，有的却总慢半拍？

翻完 Freefall v0.3.0 的代码，其实没什么玄学。它没指望靠一两个神奇参数把延迟抹平，而是老老实实承认桌面操作里混着三种密度完全不同的活儿：规则死板的小命令，根本不配排队等大模型；得看懂屏幕的复合步骤，就把看图、流式吐字、风控检查、顺序执行尽量叠起来跑；随时可能插话纠偏的长对话，才值得扛起双工长连接的成本，并行养着音频、画面和事件三条管线。真正决定桌面手感的，往往不是单个模块飙到多快，而是关键路径上还串着多少本来能拆开的等待。

同样扎心的是那些不太性感、却决定东西能不能真上桌面的硬边界：回执不算成功，新帧验过才算数；老坐标会过期，乱重放会闯祸；收发能并发，动作不能抢鼠标；本地 WebSocket 不等于数据不出门；喊停只能拦住接下来那一步，扯不回已经按下去的鼠标。自己上手写桌面 Agent 之前，先把这几笔账算明白，比多盯几张延迟柱状图管用多了。

## 参考链接

* OpenAI: [Meet Skydive](https://openai.com/index/meet-skydive/)
* OpenAI: [Skydive Safety & Deployment Note](https://deploymentsafety.openai.com/gpt-6-1-terra/skydive)
* Freefall v0.3.0 (commit `8fc22dd`): [仓库固定版本](https://github.com/walidboulanouar/freefall/tree/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a) · [README](https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/README.md) · [Release v0.3.0](https://github.com/walidboulanouar/freefall/releases/tag/v0.3.0)
* 协议与客户端：[protocol/README.md](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/protocol/README.md) · [Capture.swift](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources/FreefallClient/Capture.swift%23L585-L642) · [FrameGate.swift](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources/FreefallClient/FrameGate.swift%23L12-L56) · [ClientSession.swift AX](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources/FreefallClient/ClientSession.swift%23L1291-L1335) · [ClientSession.swift 回执与停止](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/app/Sources/FreefallClient/ClientSession.swift%23L1330-L1388) · [Windows 客户端预览](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/clients/windows/README.md)
* 路由、规划与风控：[capture/ring.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/capture/ring.py) · [server/session.py 路由](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/session.py%23L1089-L1139) · [instant.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/instant.py%23L190-L366) · [server/session.py 即时路径执行](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/session.py%23L1316-L1371) · [brain/loop.py 轮次构建](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/brain/loop.py%23L1706-L1775) · [brain/loop.py 流式与队列](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/brain/loop.py%23L1796-L1950) · [brain/loop.py 观察与重规划](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/brain/loop.py%23L2035-L2278) · [commands.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/commands.py) · [stream_guard.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/brain/stream_guard.py) · [dispatch.py](https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/dispatch.py) · [safety/gate.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/safety/gate.py%23L1837-L2099) · [decide/base.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/decide/base.py)
* 提前转写与 Live：[session.py 录音交接](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/session.py%23L610-L668) · [audio/early.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/audio/early.py%23L55-L184) · [cli.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/cli.py%23L1127-L1172) · [live/agent.py 三个循环](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/live/agent.py%23L318-L423) · [live/agent.py 工具与打断](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/live/agent.py%23L450-L595) · [live/resolve.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/live/resolve.py%23L349) · [live/gemini.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/live/gemini.py%23L51-L117) · [session.py 动作互斥](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/server/session.py%23L1551-L1598) · [config.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/config.py%23L267)
* 基准与计时：[README#latency](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/README.md%23latency) · [BENCHMARKS.md](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/BENCHMARKS.md%23push-to-talk-freefalls-own-time-and-with-a-real-models-timings) · [speed-release-measured-model.json](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/benchmarks/speed-release-measured-model.json) · [clock.py](https://www.google.com/search?q=https://github.com/walidboulanouar/freefall/blob/8fc22dd0255aebf05d1aa777dd2920ebdcdd472a/src/freefall/clock.py%23L51-L79)