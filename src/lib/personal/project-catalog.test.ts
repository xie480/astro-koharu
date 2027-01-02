import assert from 'node:assert/strict';
import test from 'node:test';
import { type ProjectRecord, projectCategoryLabels, projectCategoryOrder, projects } from './data';
import { createProjectTreeLayout, filterProjectRecords, sortProjectRecords } from './project-catalog';

const profileRepositories: [string, ProjectRecord['category']][] = [
  ['Luna-AI', 'ai-agent-apps'],
  ['HueLoom', 'ai-agent-apps'],
  ['Werewolf', 'ai-agent-apps'],
  ['Velora', 'ai-agent-apps'],
  ['Yilena-video-web', 'web-apps'],
  ['MyOneCoupon', 'web-apps'],
  ['MyShortLink', 'web-apps'],
  ['Java-project-InformationManagementSystem', 'web-apps'],
  ['gz-high-school-admission-simulator', 'web-apps'],
  ['Nyami', 'desktop-mobile-apps'],
  ['MemGuardian.Next', 'tools'],
  ['CommitScape', 'tools'],
  ['Codex_Review_Hook', 'tools'],
  ['My-Codex-Marketplace', 'skills'],
  ['DailyIntelligence', 'skills'],
  ['Frontend-Component-Research', 'skills'],
  ['bagu-drill', 'skills'],
  ['InterviewPilot', 'skills'],
  ['AlgoDrill', 'skills'],
  ['EverDate', 'skills'],
  ['GiftMuse', 'skills'],
  ['Codex-Memory-Sync', 'skills'],
  ['Storage-Guardian', 'skills'],
  ['VitaTrace', 'skills'],
  ['ScaleAtlas', 'skills'],
  ['ScaleProof', 'skills'],
  ['Finora', 'skills'],
  ['EarnScout', 'skills'],
  ['MeritLens', 'skills'],
  ['AgoraMind', 'skills'],
  ['VoxBridge', 'skills'],
  ['MangaLetter', 'skills'],
  ['CreatorPulse', 'skills'],
  ['Yilena-cpp-Tetris', 'others'],
];

const profileDescriptions = new Map([
  [
    'Luna-AI',
    '本地优先的陪伴型 AI 桌面助理，融合长期记忆、多模型对话与工具调用，能够规划复杂任务，并在执行出现偏差时局部重规划。',
  ],
  [
    'HueLoom',
    '面向 ComfyUI 的轻量化 AI 绘画工作台，支持提示词编辑、LoRA 组合、批量生图、作品筛选归档、热点题材探索及 B 站、小红书、抖音投稿交接。',
  ],
  ['Werewolf', '基于 LangGraph、FastAPI 与 Vue 3 的实时多智能体狼人杀平台，让不同 AI 玩家在同一场游戏中进行推理与博弈。'],
  ['Velora', '本地单人叙事创作工作台，通过七阶段创作 Workflow 和版本化 Game Blueprint 管理人物、世界观、大纲与分支剧情。'],
  [
    'Yilena-video-web',
    '以 B 站为参考开发的全栈视频社区，使用 Spring Boot 与 Vue 3，实现视频投稿、弹幕、评论、动态、私信以及后台审核管理。',
  ],
  [
    'MyOneCoupon',
    '采用 Spring Cloud 微服务架构的优惠券平台，涵盖优惠券创建、批量分发、领取、核销与结算等业务，关注高并发下的可靠性。',
  ],
  [
    'MyShortLink',
    '面向高并发场景的分布式短链接系统，提供短链生成、跳转、分组管理及访问统计，结合 Redis、消息队列和数据库分片处理业务。',
  ],
  [
    'Java-project-InformationManagementSystem',
    '一个基于 Java 的综合信息管理项目，包含学员、班级、教职工与部门管理，并实现权限控制、分页查询、数据统计和操作日志。',
  ],
  ['gz-high-school-admission-simulator', '模拟广州中考公办高中录取流程的单机课堂项目，展示考生、学校、志愿及录取结果。'],
  ['Nyami', '专注 Bilibili 音频内容的第三方播放器，提供音频播放、离线同步与 DSP 调音体验，支持 Android 和 Windows 桌面端。'],
  [
    'MemGuardian.Next',
    'Windows 内存诊断与自适应回收工具，综合分析可用内存、系统 Commit 和分页活动，提供 WPF 可视化工作台与受控的 Working Set 回收。',
  ],
  [
    'CommitScape',
    '将 GitHub、Gitee、GitCode 等平台的贡献记录汇总为动态贪吃蛇动画，用于展示跨代码托管平台的开发活动与提交轨迹。',
  ],
  [
    'Codex_Review_Hook',
    '面向 Codex 的任务级代码审查插件，利用生命周期 Hook 保存任务前后的 Git 快照，并对复杂或高风险变更启动独立的只读审查。',
  ],
  [
    'My-Codex-Marketplace',
    '面向 Codex 的自建插件市场，集中分发开源 Skills 与 Hooks 插件，提供统一安装入口、版本锁定及更新管理。',
  ],
  [
    'DailyIntelligence',
    '面向 GPT Dots 与 Hermes 的个人技术情报流程，筛选高价值 GitHub 项目及 AI、Agent 新闻，完成去重、核实与中文日报整理。',
  ],
  [
    'Frontend-Component-Research',
    '为 AI Coding Agent 提供跨组件库搜索与设计参考，帮助在实现前调研可复用组件、交互模式、动效及可访问性设计。',
  ],
  [
    'bagu-drill',
    '面向国内研发岗校招与社招的中文技术面试陪练 Skill，结合真实面经逐题提问、分析回答，并保存薄弱点与错题复练进度。',
  ],
  [
    'InterviewPilot',
    '面向中国大陆技术研发岗的面试备战 Skill，支持多场面试建档、证据化考点分析、动态备战计划、项目深挖、综合模拟及面后复盘，并联动 bagu-drill 和 AlgoDrill。',
  ],
  [
    'AlgoDrill',
    '面向技术面试的 Java ACM 算法训练 Skill，覆盖 Hot 100、本机 JDK 真实判题、浏览器工作台、个性化选题、错题复练和与 InterviewPilot 联动。',
  ],
  [
    'EverDate',
    '纪念日管理 Skill，支持公历与农历、周年及恋爱里程碑、准备提醒、双人策划和按授权同步 Google Calendar，私有档案与凭据加密存储。',
  ],
  [
    'GiftMuse',
    '个性化送礼顾问 Skill，结合关系、预算、心愿、禁忌与历史反馈提供有证据的礼物建议，并支持经授权与 EverDate 交换档案和纪念日。',
  ],
  [
    'Codex-Memory-Sync',
    '将 Codex 原始记忆增量备份至本机，并把 ChatGPT 与 Dots 的可访问记忆整理成结构化档案，支持按项目查询、导出与恢复预览。',
  ],
  [
    'Storage-Guardian',
    '面向 Windows 开发者与 AI Coding Agent 的智能存储管理工具，基于 NTFS USN 增量扫描和历史快照定位空间异常，支持垃圾识别、Git Worktree 管理、模型引用检查以及带持久化白名单与用户审批的安全清理。',
  ],
  [
    'VitaTrace',
    '面向 Dots 的个人健康记录与随访 Skill，通过自然对话建立加密健康档案，支持体检报告核对、症状追踪、定时健康问询及日、周、月健康趋势回顾。',
  ],
  [
    'ScaleAtlas',
    '面向 AI Coding Agent 的项目上下文与高并发设计 Skill，自动探查技术栈、中间件及部署配置，经用户确认建立项目画像，使设计、编码、测试与评审始终贴合实际业务场景、并发规模和资源约束。',
  ],
  [
    'ScaleProof',
    '面向 AI Coding Agent 的高并发验证 Skill，与 ScaleAtlas 共享项目画像和性能基线，提供分技术栈专项审查、并发正确性、性能、稳定性及前端性能测试。',
  ],
  [
    'Finora',
    '本地优先的智能个人理财助手，支持 Android 交易通知采集、Cloudflare 跨网加密同步、Windows 离线补传与加密账本，以及多账户建档、智能分类、消费洞察和预算管理。',
  ],
  [
    'EarnScout',
    '面向 Dots 的副业机会发现 Skill，通过熟悉与陌生领域双轨探索、付费需求与市场证据核验、用户能力匹配和私有候选库，发现可行副业机会。',
  ],
  [
    'MeritLens',
    '面向 AI Agent 的产品研究与购买推荐 Skill，主动发现同价位替代品，核对独立评测、负面反馈、生命周期及预算约束，并支持经授权复用购买画像与其他 Skills 的摘要。',
  ],
  [
    'AgoraMind',
    '面向技术学习者的前沿议题发现与思辨训练 Skill，以单 Agent 开展证据核验、双向质疑与讨论复盘，并经授权积累观点版本和个人技术学习画像。',
  ],
  [
    'VoxBridge',
    '基于 VoxCPM2 CUDA 的本机语音合成 Skill，提供授权音色管理、单句与多角色批量配音、单段重生成、音频拼接及字幕时间轴，通过 CLI 与 JSON 接入其他 Agent Skills。',
  ],
  [
    'MangaLetter',
    '面向漫画与小剧场创作的本地嵌字 Skill，支持横竖排文字、气泡自动布局、主体避让、局部编辑与手机预览，导出独立图层及成品而不改动原图。',
  ],
  [
    'CreatorPulse',
    '面向抖音创作者的运营分析 Skill，基于授权采集的账号与作品快照，提供阶段表现分析、异常提醒、日周月报及选题与投稿时段建议。',
  ],
  ['Yilena-cpp-Tetris', '使用 C++ 实现的俄罗斯方块小游戏，包含完整游戏源码及配套美术资源。'],
]);

const firstCommitDates = new Map([
  ['MemGuardian.Next', ['2026-10-03', '3729f385c5ccef5037dacaab008852eb4472f1f9']],
  ['gz-high-school-admission-simulator', ['2026-12-12', '0d3712731d49f0823b64fffee065d89e158ce5c3']],
  ['Java-project-InformationManagementSystem', ['2025-02-10', '501460abc0f5c5123a5b935564ff90aca2ba3fca']],
  ['HueLoom', ['2026-12-26', 'b3a0bbe9cb7b563d78f2f27aeaed5fa54db61008']],
  ['CommitScape', ['2026-12-27', '1b2c4c9866325f29a398d49273cb1abc7a98ee96']],
  ['My-Codex-Marketplace', ['2026-12-27', 'da03bf3e539a2f0398164558ee63c607b484a1c0']],
  ['Frontend-Component-Research', ['2026-12-15', '57e70d0d55cb2923539b524b0aa21ad207df46f2']],
  ['bagu-drill', ['2026-12-18', '5c6c7f8663244dca43193380e7775ec75f2c90fb']],
  ['InterviewPilot', ['2026-12-30', 'df1f3cbdafb9cf81217b661746f13f9a08d747b6']],
  ['AlgoDrill', ['2026-12-30', '221f2657850dede9b35412bc8f531fecf2bd9dbb']],
  ['EverDate', ['2026-12-30', '2c75fc0608e35c8fe0c97a88d55577f6b8c107a0']],
  ['GiftMuse', ['2026-12-30', '9976e5fa6dc035b38e50e128c42f0859313d40cc']],
  ['Codex-Memory-Sync', ['2026-12-25', '311b8adc6bc12053668846b468dc67f5132bf30c']],
  ['Storage-Guardian', ['2026-12-26', '2f9e62547a25bd386257621f6913c4e09e3cdbb0']],
  ['VitaTrace', ['2026-12-27', '044cff1069c4a53be8c7d95fde224e117691c81f']],
  ['ScaleAtlas', ['2026-12-27', '28008a9235cf5ab785f147d10b8248a614bc3114']],
  ['ScaleProof', ['2026-12-27', '096b4b83a03d5f724c509f901a05e90d3c660122']],
  ['Finora', ['2026-12-28', 'a2bdca76fd66c4f67a9380eb86aab25dc22b1ebe']],
  ['EarnScout', ['2026-12-28', '49ac5d4e4fb0ac9baafd756a87e7f39fff57c77c']],
  ['MeritLens', ['2026-12-31', '7b2959d3ce178557813cbf5b015ebb4bbb2bbe07']],
  ['AgoraMind', ['2026-12-31', '10d2a1fa0090657ca2e0b15637e6064198452190']],
  ['VoxBridge', ['2026-12-31', '54f2020913be4d68bbe69e13beabea31235d2ef2']],
  ['MangaLetter', ['2027-01-02', 'eaaf16f7f761e96535bbbbf69463c40740697742']],
  ['CreatorPulse', ['2027-01-02', '293bea22654b290db713050a016715b3d28fbaaa']],
]);

/** 核对作品集条目、GitHub 分类和项目链接没有遗漏或重复。 */
test('projects include all GitHub profile entries and preserve the legacy project', () => {
  assert.equal(projects.length, 37);
  assert.equal(profileRepositories.length, 34);
  assert.equal(profileRepositories.length + 2, 36);
  assert.equal(profileDescriptions.size, profileRepositories.length);
  assert.equal(new Set(projects.map((project) => project.id)).size, projects.length);
  assert.equal(new Set(projects.map((project) => project.sourceCode).filter(Boolean)).size, 35);
  assert.deepEqual(new Set(projectCategoryOrder), new Set(Object.keys(projectCategoryLabels)));

  for (const [repository, category] of profileRepositories) {
    const project = projects.find((entry) => entry.sourceCode === `https://github.com/xie480/${repository}`);
    assert.ok(project, `missing profile repository ${repository}`);
    assert.equal(project.title, repository, repository);
    assert.equal(project.category, category, repository);
    assert.equal(project.description, profileDescriptions.get(repository), repository);
  }

  const qingkuai = projects.find((project) => project.id === '5');
  assert.equal(qingkuai?.title, 'Qingkuai（庆快校园）');
  assert.equal(qingkuai?.description, '面向 GZHU 师生的日常工具类微信小程序，提供校园生活便捷服务，日 PV 稳定在 8,000+。');
  assert.equal(qingkuai?.detailsUrl, 'https://github.com/xie480/xie480/blob/main/doc/qingkuai.md');
  const kspark = projects.find((project) => project.id === 'kspark');
  assert.equal(kspark?.title, 'Kspark');
  assert.equal(kspark?.demo, 'https://staging-youth.gevoo.cn/');
  assert.equal(
    kspark?.description,
    '面向 K12 教育场景的 AI 教学与创作平台，以多模态 Agent 为智能底座，覆盖 AI 编程、创意创作、课程学习与作业评估。',
  );
  assert.equal(kspark?.contributionLabel, '实习项目');
  assert.equal(projects.find((project) => project.id === '9')?.sourceCode, 'https://github.com/xie480/MemGuardian');
  assert.equal(projects.filter((project) => project.status === 'completed').length, 37);
});

/** 核对首次记录日期有本地 Git 证据，并保留没有日期依据的项目为空。 */
test('first-verifiable commit dates are marked and unverified dates stay unknown', () => {
  assert.equal(firstCommitDates.size, 24);
  for (const [repository, [date, commit]] of firstCommitDates) {
    const project = projects.find((entry) => entry.sourceCode === `https://github.com/xie480/${repository}`);
    assert.equal(project?.startDate, date, repository);
    assert.equal(project?.dateBasis, repository === 'CommitScape' ? 'project-first-commit' : 'first-commit', repository);
    assert.equal(project?.dateCommit, commit, repository);
  }

  const kspark = projects.find((project) => project.id === 'kspark');
  assert.equal(kspark?.startDate, '2026-07-29');
  assert.equal(kspark?.dateBasis, 'internship-start');
  assert.equal(kspark?.dateTimelineId, '23');
  assert.equal(kspark?.dateCommit, undefined);
  assert.ok(projects.every((project) => project.startDate && project.dateBasis !== 'unknown'));
});

/** 核对旧项目的标识和日期均未因分类归并而改变。 */
test('legacy project ids and dates remain intact', () => {
  const legacyDates = new Map([
    ['1', '2026-05-01'],
    ['2', '2026-05-15'],
    ['3', '2026-05-15'],
    ['4', '2025-03-01'],
    ['5', '2025-06-01'],
    ['55', '2025-03-01'],
    ['6', '2025-08-01'],
    ['7', '2025-08-15'],
    ['8', '2026-10-07'],
    ['9', '2026-06-14'],
    ['56', '2026-11-21'],
    ['57', '2026-11-30'],
  ]);
  for (const [id, date] of legacyDates) {
    assert.equal(projects.find((project) => project.id === id)?.startDate, date, id);
  }
  assert.equal(projects.find((project) => project.id === '57')?.sourceCode, 'https://github.com/xie480/Codex_Review_Hook');
});

/** 验证分类、状态和多词关键词都按同一套项目数据过滤。 */
test('project filters combine category, status, and every query term', () => {
  const webProjects = filterProjectRecords(projects, { category: 'web-apps' });
  assert.equal(webProjects.length, 5);
  assert.ok(webProjects.every((project) => project.category === 'web-apps'));

  const completedSkills = filterProjectRecords(projects, { category: 'skills', status: 'completed' });
  assert.equal(completedSkills.length, 20);
  assert.ok(completedSkills.every((project) => project.category === 'skills' && project.status === 'completed'));
  assert.equal(filterProjectRecords(projects, { status: 'unknown' }).length, 0);

  const storage = filterProjectRecords(projects, { query: 'Storage USN' });
  assert.deepEqual(
    storage.map((project) => project.id),
    ['storage-guardian'],
  );
  assert.equal(filterProjectRecords(projects, { query: 'does-not-exist' }).length, 0);
});

/** 验证树节点按日期纵向生长，日期未知节点位于独立末尾区域。 */
test('tree layout keeps category branches and chronological node order', () => {
  const layout = createProjectTreeLayout(projects);
  const sorted = sortProjectRecords(projects);
  assert.equal(layout.branches.length, 7);
  assert.deepEqual(
    layout.nodes.map((node) => node.project.id),
    sorted.map((project) => project.id),
  );
  assert.ok(layout.nodes.every((node, index) => index === 0 || node.y > layout.nodes[index - 1].y));
  assert.equal(layout.unknownSeparatorY, undefined);
  assert.ok(layout.nodes.every((node) => node.project.startDate));
  assert.deepEqual(
    layout.yearMarkers.map((marker) => marker.year),
    ['2025', '2026', '2027'],
  );

  const sample = [
    { id: 'late', title: 'Late', category: 'skills', startDate: '2026-02-01' },
    { id: 'unknown', title: 'Unknown', category: 'tools' },
    { id: 'early', title: 'Early', category: 'tools', startDate: '2025-02-01' },
  ] as ProjectRecord[];
  assert.ok(createProjectTreeLayout(sample).unknownSeparatorY);
  assert.deepEqual(
    sortProjectRecords(sample).map((project) => project.id),
    ['early', 'late', 'unknown'],
  );
});
