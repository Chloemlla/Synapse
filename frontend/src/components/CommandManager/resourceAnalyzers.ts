export function resolveCommandPayload(data: any): any {
  if (data == null) return data;
  if (data.mode === 'cookie-session' && 'payload' in data) return data.payload;
  if (data.payload !== undefined && !data.data) return data.payload;
  return data;
}

export async function maybeDecryptCommandResponse(data: any): Promise<any> {
  return resolveCommandPayload(data);
}

export interface CommandHistory {
  historyId: string;
  command: string;
  result: string;
  executedAt: string;
  status: 'success' | 'failed';
  executionTime: number;
  errorMessage: string;
}

export interface CommandQueueItem {
  commandId: string;
  command: string;
  addedAt: string;
  status: string;
}

export interface ServerStatus {
  uptime: number;
  memory_usage: {
    rss: number;
    heapTotal: number;
    heapUsed: number;
    external: number;
  };
  cpu_usage_percent: number;
  platform: string;
  arch: string;
  node_version: string;
  pid?: number;
  startTime?: number;
  version?: string;
  versions?: {
    node: string;
    v8: string;
    uv: string;
    zlib: string;
    ares: string;
    modules: string;
    nghttp2: string;
    napi: string;
    llhttp: string;
    openssl: string;
    cldr: string;
    icu: string;
    tz: string;
    unicode: string;
  };
}

// 格式化内存使用量
export function formatMemory(bytes: number) {
  const mb = bytes / 1024 / 1024;
  return `${mb.toFixed(2)} MB`;
}

// 格式化运行时间
export function formatUptime(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${days}天 ${hours}小时 ${minutes}分钟`;
}

// 获取内存使用状态颜色
export function getMemoryStatusColor(percentage: number) {
  if (percentage < 50) return 'text-emerald-600';
  if (percentage < 80) return 'text-amber-600';
  return 'text-rose-600';
}

// 获取CPU使用状态颜色
export function getCPUStatusColor(percentage: number) {
  if (percentage < 30) return 'text-emerald-600';
  if (percentage < 70) return 'text-amber-600';
  return 'text-rose-600';
}

// 内存使用情况分析
export function analyzeMemoryUsage(memoryUsage: any) {
  const heapUsed = memoryUsage.heapUsed;
  const heapTotal = memoryUsage.heapTotal;
  const rss = memoryUsage.rss;
  const external = memoryUsage.external;

  const heapUsagePercent = (heapUsed / heapTotal) * 100;
  const rssToHeapRatio = rss / heapTotal;

  let status = '';
  let level = '';
  const suggestions: string[] = [];

  // 分析堆内存使用情况
  if (heapUsagePercent < 30) {
    status = '内存使用情况良好';
    level = 'excellent';
    suggestions.push('系统运行稳定，内存资源充足');
  } else if (heapUsagePercent < 60) {
    status = '内存使用情况正常';
    level = 'good';
    suggestions.push('内存使用在合理范围内');
  } else if (heapUsagePercent < 80) {
    status = '内存使用较高，需要关注';
    level = 'warning';
    suggestions.push('建议监控内存使用趋势');
    suggestions.push('考虑优化内存密集型操作');
  } else if (heapUsagePercent < 90) {
    status = '内存使用过高，需要优化';
    level = 'critical';
    suggestions.push('立即检查内存泄漏');
    suggestions.push('考虑重启服务释放内存');
    suggestions.push('优化代码中的内存使用');
  } else {
    status = '内存使用严重超载';
    level = 'danger';
    suggestions.push('立即重启服务');
    suggestions.push('检查内存泄漏问题');
    suggestions.push('考虑增加服务器内存');
  }

  // 分析RSS内存情况
  if (rssToHeapRatio > 3) {
    status += '，RSS内存占用过高';
    suggestions.push('检查是否有大量外部内存占用');
    suggestions.push('考虑优化第三方库使用');
  }

  // 分析外部内存情况
  if (external > heapTotal * 0.5) {
    status += '，外部内存占用较多';
    suggestions.push('检查Buffer和Stream使用情况');
    suggestions.push('优化文件操作和网络请求');
  }

  return {
    status,
    level,
    suggestions,
    heapUsagePercent: heapUsagePercent.toFixed(1),
    rssToHeapRatio: rssToHeapRatio.toFixed(2),
    externalRatio: ((external / heapTotal) * 100).toFixed(1)
  };
}

// CPU使用情况分析
export function analyzeCPUUsage(cpuUsage: number) {
  let status = '';
  let level = '';
  const suggestions: string[] = [];

  if (cpuUsage < 20) {
    status = 'CPU使用率很低，系统负载轻松';
    level = 'excellent';
    suggestions.push('系统运行非常稳定');
    suggestions.push('可以处理更多并发请求');
  } else if (cpuUsage < 50) {
    status = 'CPU使用率正常，系统运行良好';
    level = 'good';
    suggestions.push('系统负载在合理范围内');
  } else if (cpuUsage < 80) {
    status = 'CPU使用率较高，需要注意';
    level = 'warning';
    suggestions.push('监控CPU使用趋势');
    suggestions.push('检查是否有CPU密集型操作');
  } else if (cpuUsage < 95) {
    status = 'CPU使用率过高，需要优化';
    level = 'critical';
    suggestions.push('检查CPU密集型任务');
    suggestions.push('考虑负载均衡');
    suggestions.push('优化代码性能');
  } else {
    status = 'CPU使用率严重超载';
    level = 'danger';
    suggestions.push('立即检查系统负载');
    suggestions.push('考虑重启服务');
    suggestions.push('检查是否有死循环或异常进程');
  }

  return {
    status,
    level,
    suggestions,
    usage: cpuUsage.toFixed(1)
  };
}

// 获取状态等级对应的样式
export function getStatusLevelStyle(level: string) {
  switch (level) {
    case 'excellent':
      return 'bg-emerald-100 border-emerald-300 text-emerald-800';
    case 'good':
      return 'bg-emerald-100 border-emerald-300 text-emerald-800';
    case 'warning':
      return 'bg-amber-100 border-amber-300 text-amber-800';
    case 'critical':
      return 'bg-orange-100 border-orange-300 text-orange-800';
    case 'danger':
      return 'bg-rose-100 border-rose-300 text-rose-800';
    default:
      return 'bg-slate-100 border-slate-300 text-slate-800';
  }
}

// 分析资源使用趋势
export function analyzeResourceTrend(history: Array<{ timestamp: Date; memoryUsage: number; cpuUsage: number }>) {
  if (history.length < 2) {
    return {
      memoryTrend: 'stable',
      cpuTrend: 'stable',
      memoryChange: 0,
      cpuChange: 0,
      trendDescription: '数据不足，无法分析趋势'
    };
  }

  const recent = history.slice(-3); // 最近3个数据点
  const older = history.slice(-6, -3); // 前3个数据点

  const recentMemoryAvg = recent.reduce((sum, item) => sum + item.memoryUsage, 0) / recent.length;
  const olderMemoryAvg = older.reduce((sum, item) => sum + item.memoryUsage, 0) / older.length;
  const memoryChange = recentMemoryAvg - olderMemoryAvg;

  const recentCpuAvg = recent.reduce((sum, item) => sum + item.cpuUsage, 0) / recent.length;
  const olderCpuAvg = older.reduce((sum, item) => sum + item.cpuUsage, 0) / older.length;
  const cpuChange = recentCpuAvg - olderCpuAvg;

  let memoryTrend = 'stable';
  let cpuTrend = 'stable';
  let trendDescription = '';

  // 分析内存趋势
  if (memoryChange > 5) {
    memoryTrend = 'increasing';
    trendDescription += '内存使用呈上升趋势，';
  } else if (memoryChange < -5) {
    memoryTrend = 'decreasing';
    trendDescription += '内存使用呈下降趋势，';
  }

  // 分析CPU趋势
  if (cpuChange > 10) {
    cpuTrend = 'increasing';
    trendDescription += 'CPU使用呈上升趋势';
  } else if (cpuChange < -10) {
    cpuTrend = 'decreasing';
    trendDescription += 'CPU使用呈下降趋势';
  }

  if (!trendDescription) {
    trendDescription = '资源使用相对稳定';
  }

  return {
    memoryTrend,
    cpuTrend,
    memoryChange: memoryChange.toFixed(1),
    cpuChange: cpuChange.toFixed(1),
    trendDescription
  };
}
