import { resourcesApi, Resource } from '../../api/resources';

export function localDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export async function loadResourceOptions(): Promise<Resource[]> {
  const resources: Resource[] = [];
  for (let page = 1; page <= 1000; page++) {
    const result = await resourcesApi.getAdminResources(page);
    resources.push(...result.resources);
    if (resources.length >= result.total) return resources;
    if (!result.resources.length) break;
  }
  throw new Error('资源列表未加载完整，请稍后重试');
}
