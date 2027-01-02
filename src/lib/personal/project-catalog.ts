import {
  type ProjectCategory,
  type ProjectRecord,
  type ProjectStatus,
  projectCategoryLabels,
  projectCategoryOrder,
  projectStatusLabels,
} from './data';

const TREE_WIDTH = 960;
const TREE_MARGIN = 80;
const ROOT_Y = 48;
const CATEGORY_Y = 128;
const FIRST_NODE_Y = 208;
const NODE_ROW_GAP = 54;
const TREE_BOTTOM_PADDING = 56;

export interface ProjectFilters {
  category?: ProjectCategory;
  status?: ProjectStatus;
  query?: string;
}

export interface ProjectTreeBranch {
  category: ProjectCategory;
  label: string;
  x: number;
  endY: number;
  nodeCount: number;
}

export interface ProjectTreeNode {
  project: ProjectRecord;
  x: number;
  y: number;
  label: string;
  year?: string;
}

export interface ProjectTreeLayout {
  width: number;
  height: number;
  rootX: number;
  rootY: number;
  categoryY: number;
  branches: ProjectTreeBranch[];
  nodes: ProjectTreeNode[];
  yearMarkers: { year: string; y: number }[];
  unknownSeparatorY?: number;
}

/** 按可核实日期从早到晚排列，日期未知的项目集中放在末尾。 */
export function sortProjectRecords(records: readonly ProjectRecord[]): ProjectRecord[] {
  return [...records].sort((left, right) => {
    if (left.startDate && right.startDate) {
      const dateOrder = left.startDate.localeCompare(right.startDate);
      if (dateOrder !== 0) return dateOrder;
    } else if (left.startDate) {
      return -1;
    } else if (right.startDate) {
      return 1;
    }
    return left.title.localeCompare(right.title, 'zh-CN') || left.id.localeCompare(right.id);
  });
}

/** 使用同一份项目记录同时执行分类、状态与关键词过滤。 */
export function filterProjectRecords(records: readonly ProjectRecord[], filters: ProjectFilters): ProjectRecord[] {
  const terms = filters.query?.trim().toLocaleLowerCase('zh-CN').split(/\s+/).filter(Boolean) ?? [];

  return records.filter((project) => {
    if (filters.category && project.category !== filters.category) return false;
    if (filters.status && project.status !== filters.status) return false;
    if (terms.length === 0) return true;

    const searchable = [
      project.title,
      project.description,
      projectCategoryLabels[project.category],
      projectStatusLabels[project.status],
      project.contributionLabel ?? '',
      ...project.techStack,
    ]
      .join(' ')
      .toLocaleLowerCase('zh-CN');
    return terms.every((term) => searchable.includes(term));
  });
}

/** 生成类别枝干、按时间排列的节点以及供年份分隔线使用的位置。 */
export function createProjectTreeLayout(records: readonly ProjectRecord[]): ProjectTreeLayout {
  const sorted = sortProjectRecords(records);
  const categoryPositions = new Map(
    projectCategoryOrder.map((category, index) => [
      category,
      TREE_MARGIN + ((TREE_WIDTH - TREE_MARGIN * 2) * index) / (projectCategoryOrder.length - 1),
    ]),
  );
  const knownCount = sorted.filter((project) => Boolean(project.startDate)).length;
  const yearMarkers: ProjectTreeLayout['yearMarkers'] = [];
  let previousYear = '';
  const nodes = sorted.map((project, index) => {
    const year = project.startDate?.slice(0, 4);
    const y = FIRST_NODE_Y + index * NODE_ROW_GAP;
    if (year && year !== previousYear) yearMarkers.push({ year, y });
    previousYear = year ?? '';
    return {
      project,
      x: categoryPositions.get(project.category) ?? TREE_WIDTH / 2,
      y,
      label: getProjectTreeLabel(project.title),
      ...(year ? { year } : {}),
    };
  });
  const branches = projectCategoryOrder.map((category) => {
    const categoryNodes = nodes.filter((node) => node.project.category === category);
    const lastNode = categoryNodes.at(-1);
    return {
      category,
      label: projectCategoryLabels[category],
      x: categoryPositions.get(category) ?? TREE_WIDTH / 2,
      endY: Math.max(CATEGORY_Y + 34, lastNode?.y ?? CATEGORY_Y + 34),
      nodeCount: categoryNodes.length,
    };
  });
  const unknownSeparatorY =
    knownCount < sorted.length ? FIRST_NODE_Y + knownCount * NODE_ROW_GAP - NODE_ROW_GAP / 2 : undefined;
  const height = Math.max(320, FIRST_NODE_Y + sorted.length * NODE_ROW_GAP + TREE_BOTTOM_PADDING);

  return {
    width: TREE_WIDTH,
    height,
    rootX: TREE_WIDTH / 2,
    rootY: ROOT_Y,
    categoryY: CATEGORY_Y,
    branches,
    nodes,
    yearMarkers,
    ...(unknownSeparatorY === undefined ? {} : { unknownSeparatorY }),
  };
}

/** 在树上缩短过长名称；完整项目名仍保留在无障碍名称和项目总览中。 */
export function getProjectTreeLabel(title: string, maxCharacters = 16): string {
  const characters = Array.from(title);
  if (characters.length <= maxCharacters) return title;
  return `${characters.slice(0, maxCharacters - 1).join('')}…`;
}
