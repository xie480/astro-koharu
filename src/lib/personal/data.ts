import projectsData from '@/data/mizuki/projects.json';
import timelineData from '@/data/mizuki/timeline.json';

export type ProjectCategory =
  | 'ai-agent-apps'
  | 'web-apps'
  | 'desktop-mobile-apps'
  | 'mini-programs'
  | 'tools'
  | 'skills'
  | 'others';

export type ProjectStatus = 'completed' | 'in-progress' | 'planned' | 'unknown';

export type ProjectDateBasis = 'first-commit' | 'project-first-commit' | 'internship-start' | 'unknown';

export interface ProjectRecord {
  id: string;
  title: string;
  description: string;
  image?: string;
  showImage?: boolean;
  category: ProjectCategory;
  techStack: string[];
  status: ProjectStatus;
  sourceCode?: string;
  demo?: string;
  detailsUrl?: string;
  contributionLabel?: string;
  startDate?: string;
  endDate?: string;
  dateBasis?: ProjectDateBasis;
  dateCommit?: string;
  dateTimelineId?: string;
  featured?: boolean;
}

export type TimelineType = 'project' | 'education' | 'achievement' | 'work';

export interface TimelineRecord {
  id: string;
  title: string;
  description: string;
  type: TimelineType;
  startDate: string;
  endDate?: string;
  organization?: string;
  position?: string;
  location?: string;
  achievements?: string[];
  skills?: string[];
  links?: { name: string; url: string; type?: string }[];
  icon?: string;
  color?: string;
}

export const projectCategoryOrder: ProjectCategory[] = [
  'ai-agent-apps',
  'web-apps',
  'desktop-mobile-apps',
  'mini-programs',
  'tools',
  'skills',
  'others',
];

export const projectCategoryLabels: Record<ProjectCategory, string> = {
  'ai-agent-apps': 'AI 与智能体应用',
  'web-apps': 'Web 应用',
  'desktop-mobile-apps': '桌面与移动应用',
  'mini-programs': '小程序',
  tools: '工具',
  skills: '智能体技能',
  others: '其他',
};

export const projectStatusLabels: Record<ProjectStatus, string> = {
  completed: '已完成',
  'in-progress': '进行中',
  planned: '计划中',
  unknown: '状态待核验',
};

export const timelineTypeLabels: Record<TimelineType, string> = {
  project: '项目',
  education: '学习',
  achievement: '成就',
  work: '工作',
};

export const projects: ProjectRecord[] = projectsData as ProjectRecord[];
// 静态 JSON 导入会把分类字面量拓宽为 string；这里统一声明项目支持的四类。
const timelineRecords: TimelineRecord[] = timelineData.map((event) => ({
  ...event,
  type: event.type as TimelineType,
}));
export const timeline: TimelineRecord[] = [...timelineRecords].sort((a, b) => b.startDate.localeCompare(a.startDate));

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'UTC',
});

/** An explicit UTC date keeps date-only source values on their original calendar day. */
export const displayPersonalDate = (date: string): string => dateFormatter.format(new Date(`${date}T00:00:00Z`));

/** Stable input order is retained for events sharing the same start date. */
export function groupTimelineByYear(events: readonly TimelineRecord[]) {
  const groups = new Map<string, TimelineRecord[]>();
  for (const event of [...events].sort((a, b) => b.startDate.localeCompare(a.startDate))) {
    const year = event.startDate.slice(0, 4);
    const entries = groups.get(year) ?? [];
    entries.push(event);
    groups.set(year, entries);
  }
  return [...groups].map(([year, events]) => ({ year, events }));
}
