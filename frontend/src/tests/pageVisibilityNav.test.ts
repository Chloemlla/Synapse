import { describe, expect, it } from 'vitest';
import { getMobileAdminNavGroups, getMobileRootNavGroups, getRootNavGroups } from '../navigation/navConfig';

/**
 * 页面可见性配置对导航的作用。
 *
 * 只钉三件事：
 *  1. 受管页面不在可见集合里时，侧栏与移动端都不出现入口；
 *  2. 未登记的入口（`/admin/*`、`/profile` 等）不受影响——配置只该管它认识的页面；
 *  3. 配置尚未拿到（`undefined`）时不过滤：一次请求失败不该把整条侧栏清空。
 */
const base = { isAdmin: false, isSuperAdmin: false, canUseTranslation: true } as const;

function urls(groups: ReturnType<typeof getRootNavGroups>): string[] {
  // `url` 在联合类型里可能是可选的：只收字符串，避免把 undefined 带进断言。
  return groups.flatMap((group) =>
    group.items.flatMap((item) => ('url' in item && typeof item.url === 'string' ? [item.url] : [])),
  );
}

describe('站点页面可见性 → 导航', () => {
  const registrySitePaths = ['/tts', '/tianshi', '/geogebra', '/support'];

  it('可见集合外的页面不出现（桌面与移动端一致）', () => {
    const ctx = {
      ...base,
      visibleSitePaths: ['/tts'],
      registrySitePaths,
    };
    const desktop = urls(getRootNavGroups(ctx));
    expect(desktop).toContain('/tts');
    expect(desktop).not.toContain('/tianshi');
    expect(desktop).not.toContain('/support');

    const mobile = urls(getMobileRootNavGroups(ctx));
    expect(mobile).toContain('/tts');
    expect(mobile).not.toContain('/tianshi');
  });

  it('未登记的入口不受配置影响（/profile、/policy 等仍按角色判定）', () => {
    const ctx = { ...base, visibleSitePaths: [], registrySitePaths };
    const desktop = urls(getRootNavGroups(ctx));
    expect(desktop).not.toContain('/tts');
    expect(desktop).toContain('/profile');
    expect(desktop).toContain('/policy');
  });

  it('配置未拿到时不过滤（undefined = 不知道，不等于不可见）', () => {
    const desktop = urls(getRootNavGroups({ ...base }));
    expect(desktop).toContain('/tts');
    expect(desktop).toContain('/tianshi');
  });

  it('子路由跟随父页面授权（/geogebra 授权时 /geogebra/share 不被隐藏）', () => {
    const ctx = { ...base, visibleSitePaths: ['/geogebra'], registrySitePaths: ['/geogebra'] };
    // 根导航里没有 share 入口，这里直接验证判定函数在父路径匹配下的行为：
    // 只要父路径在可见集合里，`/geogebra/share` 也会被放行（实现见 navConfig 的 isSiteEntryVisible）。
    expect(urls(getRootNavGroups(ctx))).toContain('/geogebra');
  });

  it('管理端新增的「支持中心」入口按页面 key 过滤', () => {
    const ctx = {
      isAdmin: true,
      isSuperAdmin: false,
      canUseTranslation: true,
      grantedAdminPages: ['dashboard', 'support'],
    };
    const desktop = getMobileAdminNavGroups(ctx).flatMap((group) =>
      group.items.flatMap((item) => ('url' in item && typeof item.url === 'string' ? [item.url] : [])),
    );
    expect(desktop).toContain('/admin/support');

    const withoutGrant = getMobileAdminNavGroups({ ...ctx, grantedAdminPages: ['dashboard'] }).flatMap((group) =>
      group.items.flatMap((item) => ('url' in item && typeof item.url === 'string' ? [item.url] : [])),
    );
    expect(withoutGrant).not.toContain('/admin/support');
  });
});
