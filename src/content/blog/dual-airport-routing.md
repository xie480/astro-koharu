---
link: 'dual-airport-routing'
title: '双机场 VPN 怎么配？让 AI 服务走固定节点，把 YouTube 分出去'
date: '2026-12-29 13:00:00'
description: '用 Mihomo 的两份 proxy-providers 分开订阅。Android 上让微信、QQ 绕过 Clash Mi，Windows 上保留 Clash Verge Rev 的 TUN，再从连接记录和用量检查视频到底走了哪条线路。'
cover: /img/posts/dual-airport-routing.svg
categories: [技术笔记]
tags: [Mihomo, Clash Mi, Clash Verge Rev, VPN]
keywords: [双机场分流, proxy-providers, 固定出口, YouTube, TUN]
catalog: true
tocNumbering: true
draft: true
---

假如我一边用 Gemini，一边在 YouTube 上看教程，这两个网站都属于 Google，那我给 Google 单独准备的机场，岂不是还得负责把视频给我下回来？

我可能只问了 Gemini 一句话，视频却一直在放。手里正好有两个机场，我打算给 ChatGPT、Claude、Gemini 和平时用的 Google 服务留一个相对稳定的出口，把视频分给另一个通用机场。

手机和电脑上各开一个客户端就够了。国内网站和家里的路由器能直连的，连通用机场的流量也不用花。

![两份订阅各自供给一个策略组，直连不经过机场](./assets/dual-airport-routing/01-routes.svg)

## 一个客户端怎么用两份订阅？

平时导入两条订阅，在配置页选中其中一条，切换的是整份配置，连带里面的规则也跟着换了。我这里把规则留在自己写的本地配置里，只从两个机场取节点列表。这样换通用机场的时候，没必要再去改一遍 ChatGPT 的规则。

先保留原配置，记下当前选中的是哪一份。下面给的是简化版，两个组都先手选，方便核对分流。把两段 YAML 放在**同一个本地文件**里。两家都得提供 Mihomo 能直接读取的节点集合，别把订阅管理网页当成节点列表。

```yaml
mode: rule
profile:
  store-selected: true

proxy-providers:
  Airport-A:
    type: http
    url: "https://a.invalid/replace-me"
    path: ./providers/airport-a.yaml
    interval: 86400
  Airport-B:
    type: http
    url: "https://b.invalid/replace-me"
    path: ./providers/airport-b.yaml
    interval: 43200

proxy-groups:
  - name: AI-Fixed
    type: select
    use: [Airport-A]
  - name: General
    type: select
    use: [Airport-B]
```

两条 `.invalid` 地址不能用，自己在本机替换。改完以后这份文件就有了订阅凭据，和下载下来的节点缓存一样，都别往公开仓库里放。

拿第一组来说，`use` 指定去 Airport-A 取节点，`select` 让我自己挑一个。哪怕今天另一个节点快了十几毫秒，我也没打算让 ChatGPT 跟着换出口。

我实际用的完整版里，`AI-Fixed` 固定用手选的节点，另留一个手动备用组，需要时自己切。看视频就随意多了，`General` 可以手选节点，我平时选的是组里的 `General-Auto`，由它[测速选节点](https://wiki.metacubex.one/config/proxy-groups/url-test/)。面板里的 `GLOBAL` 留给内核全局模式用，规则模式走到最后看的是 `MATCH,General`。

那怎么还配了个 `interval`？它管的是[订阅多久更新一次](https://wiki.metacubex.one/config/proxy-providers/)，单位是秒。上面 A 一天、B 半天，实际按各自的刷新限制调整。客户端得在运行，手机上也别指望后台任务能掐着点执行。

`store-selected` 用来[记住策略组的选择](https://wiki.metacubex.one/config/general/)。两台设备各选各的。**手动固定的是节点，公网 IP 还得看服务商。** 同名节点后面可能有多个出口，供应商也可能调整线路。

## 把 YouTube 写在 Google 前面

如果只写了 `DOMAIN-SUFFIX,google.com`，它其实匹配不到 `youtube.com`。那为什么还要强调顺序？

因为下面用的是域名**集合**。一份覆盖 Google 旗下服务的集合里可能也收录了 YouTube 的域名。Mihomo [从上往下匹配规则](https://wiki.metacubex.one/config/rules/)，假如两条都能匹配，先命中 Google，视频就跟 Gemini 一起走了。具体有没有重叠，取决于你装的那份数据。

![以视频请求为例，先命中 YouTube 就交给 General，未命中才继续判断](./assets/dual-airport-routing/02-order.svg)

接着往文件里写。这个例子需要可用的 GeoSite 和 GeoIP 数据，前者要有 `youtube`、`google`、`cn` 三个分类，后者要能查询 CN。先看客户端的地理数据更新结果和内核加载日志，缺分类就按所用数据源调整。只支持域名后缀的环境，可以逐条列出域名，但覆盖范围也会跟着变。

```yaml
rules:
  - IP-CIDR,127.0.0.0/8,DIRECT,no-resolve
  - IP-CIDR,10.0.0.0/8,DIRECT,no-resolve
  - IP-CIDR,172.16.0.0/12,DIRECT,no-resolve
  - IP-CIDR,192.168.0.0/16,DIRECT,no-resolve
  - IP-CIDR6,::1/128,DIRECT,no-resolve
  - IP-CIDR6,fc00::/7,DIRECT,no-resolve
  - IP-CIDR6,fe80::/10,DIRECT,no-resolve
  - DOMAIN-SUFFIX,local,DIRECT
  - DOMAIN-SUFFIX,youtube.com,General
  - DOMAIN-SUFFIX,googlevideo.com,General
  - DOMAIN-SUFFIX,ytimg.com,General
  - GEOSITE,youtube,General
  - DOMAIN-SUFFIX,chatgpt.com,AI-Fixed
  - DOMAIN-SUFFIX,openai.com,AI-Fixed
  - DOMAIN-SUFFIX,oaistatic.com,AI-Fixed
  - DOMAIN-SUFFIX,oaiusercontent.com,AI-Fixed
  - DOMAIN-SUFFIX,claude.ai,AI-Fixed
  - DOMAIN-SUFFIX,claude.com,AI-Fixed
  - DOMAIN-SUFFIX,anthropic.com,AI-Fixed
  - DOMAIN,gemini.google.com,AI-Fixed
  - GEOSITE,google,AI-Fixed
  - GEOSITE,cn,DIRECT
  - GEOIP,CN,DIRECT
  - MATCH,General
```

我特意把 `googlevideo.com` 单独写了出来。打开 YouTube 首页，能看到一排缩略图，只能说明图片加载出来了。点进去拖一下进度条，再去连接里找传视频数据的请求，这才是我们关心的那笔流量。至于登录时跳到的 Google 账号页面，照样可能走 A。同一个标签页里的请求也可以分开走。

最后一行还有个代价。一个国内 App 用了没收录的新域名，目标 IP 又没被识别为国内，它也会走 General。反过来，漏掉的 AI 附属域名也可能走 B。碰到这种情况，查清具体主机名，在兜底前补一条精确规则，别顺手把整个共享 CDN 都划给某一家。

前几条的 `no-resolve` 表示不为了这条 IP 规则额外解析域名。如果家里的 NAS 用自定义域名访问，最好把这个域名也明确写在前面。域名规则则要求内核能拿到域名。只看到目标 IP 时，先排查应用自己的加密 DNS、客户端 DNS 接管和域名映射，再考虑是否需要嗅探。这里沿用客户端已有的 DNS 设置，没把某一套 DNS 或 Fake-IP 配置当成两端通用的前提。

## 手机上排除微信，电脑上为什么还开着 TUN？

![Android 按应用绕过 VPN，Windows 将 TUN 接管的连接交给规则判断](./assets/dual-airport-routing/03-entry.svg)

**Android · Clash Mi**

1. 导入刚才的本地文件，选中它，切到规则模式。到策略组里看看 A、B 的列表有没有混在一起，分别选好节点。
2. 打开 Android 端的应用分流，选择排除或绕过 VPN 的模式，勾选微信、QQ。注意看清列表的含义，选成“仅代理所选应用”效果刚好反过来。
3. 重新连接 VPN，按系统提示授权。关掉原有连接再打开微信、QQ 和浏览器，分别试一下。

为什么已经写了国内直连，还要单独排除这两个应用？举个例子，把同一条外部链接发到微信里，用微信内置页面打开和复制到浏览器打开，发请求的可能是两个应用。只要请求确实由被排除的微信发出，它连上面那张规则表都不会走。跳到外部浏览器以后，就得按浏览器的分流设置重新判断了。

**Windows · Clash Verge Rev**

1. 在订阅管理里新建或导入本地配置并启用，在代理页切到规则模式。检查最终生效的配置，尤其是全局扩展脚本有没有把旧规则插到最前面。
2. 保持虚拟网卡（TUN）开启。若客户端提示服务未就绪，先按提示完成服务安装，再确认网卡启动成功。
3. 在两个组里分别选好节点。用浏览器访问局域网设备和外部网站，对照连接页看命中的规则和最终策略。

TUN 管哪些连接进内核，进来以后还可以选 DIRECT。所以在连接页看到国内请求很正常，点开看它最后交给了谁。

Android 上我只在系统 VPN 层排除了微信和 QQ。Windows 上我把这两个官方客户端的进程直连规则放在域名规则前面，例如 `PROCESS-NAME,QQ.exe,DIRECT`。进程名以任务管理器“详细信息”里实际发起连接的可执行文件为准，内核得能识别它。两条路径我都配了，但还没在 Windows 上启动微信和 QQ 验证命中情况。

菜单叫法会随版本变化，可对照 [Clash Mi 1.0.35.3002](https://github.com/KaringX/clashmi/releases/tag/v1.0.35.3002) 和 [Clash Verge Rev 2.6.0](https://github.com/clash-verge-rev/clash-verge-rev/releases/tag/v2.6.0) 的发布记录。这里的版本用于查阅，不代表两端都在这些版本上跑过测试。

## 怎么知道扣的是哪一家的流量？

先暂停下载和同步，记下两边的剩余流量。每次只做一件事，重新建立连接，按时间和域名在客户端里找对应记录。

| 实际操作 | 重点看哪里 |
| --- | --- |
| 分别打开 ChatGPT、Claude、Gemini 和 Google 搜索 | 主请求都应走 AI-Fixed，再展开看是不是选定的 A 节点 |
| 播放一小段 YouTube 视频 | 找传输量持续增加的媒体连接，应走 General → B |
| 打开一个不在上述集合里的境外站点 | 确认命中 MATCH，走 B |
| 访问国内站点、打开国内 App、用内网地址访问 NAS | 已接管的目标应走 DIRECT，系统已绕过的连接可能不显示 |
| Android 上用微信和 QQ 发消息 | 核对排除列表和应用归属，连接页没有记录只能作为旁证 |

这里还有个坑，随手打开一个查 IP 的网站，查到的很可能是 **B 的出口**，因为它也落到了 MATCH。要核对 A，可以临时把可信查询站的准确域名写成 `DOMAIN,查询站域名,AI-Fixed`，放在宽泛规则之前，确认命中后再查。重连后复查，测完删掉临时规则。这只能说明查询请求当时的出口。

![单独刷新订阅后复查所选节点、新连接和账单，异常时切回原配置](./assets/dual-airport-routing/04-refresh.svg)

再看两家的用量变化。视频播放期间主要增长的应该是 B 的已用量。等服务商统计更新后再对账，留意倍率、后台流量和计费粒度，客户端统计的字节数未必和扣费量一样。此前 Windows 上做过的 HTTPS 与路由核验是 11/11 通过。这个结果不能替代 Android 验证，也说明不了下次刷新以后出口还在不在。

我会把两份订阅分开刷新。客户端有代理集合更新入口时，先只更新 A，检查 B 的列表和选择有没有变化，再反过来试一次。如果只有整份配置的更新按钮，就看各自的刷新日志，别拿重新导入本地文件代替。遇到节点列表为空，先看订阅是否过期、返回格式和缓存路径。列表还在但原节点改名或下线了，就暂停需要稳定出口的操作，重新手选并验证，不能假定客户端一定会断开。

如果只有订阅地址直连不通，可以给对应的 provider 单独指定 [`proxy`](https://wiki.metacubex.one/config/proxy-providers/#proxy)，借已经能用的出口下载更新。这里有个先后顺序。旧缓存里的 A 节点还能用，走它刷新 A 可能没问题。换台新设备，第一次下载 A 就得先连上 A，没缓存就卡住了。首次导入先用直连或另一条独立可用的线路。客户端自己更新整份订阅时，未必沿用内核的这个设置。

要是连配置都加载不起来，先切回保留的原配置，恢复之前的应用排除、TUN 和 DNS 设置，重连后复查。尤其注意这些开关有些保存在客户端里，换回 YAML 不一定跟着恢复。

这套配置只安排客户端接收到的连接，不能保证所有流量都被接管，也不能保证服务可用。使用前请确认当地法律、所在网络的管理规定，以及订阅和目标服务的地区、账号与使用条款。
