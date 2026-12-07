import { createRef } from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GeoGebraApplet, { type GeoGebraHandle } from "../components/geogebra/GeoGebraApplet";

/**
 * 全屏切换依赖「revision 变化 → 整块重新 inject → 就绪后重跑脚本」这条链路，这里钉住两点契约：
 *  1. revision 变化必须真的重建 applet。GeoGebra 的响应式缩放只缩不放，留在旧实例上改尺寸
 *     不会按新屏幕重新布局。
 *  2. 重建前抓到的拖动点要在「锁定点位」之前放回去。锁定之后点不再接受重定义，顺序反了
 *     用户拖好的位置就会悄无声息地丢掉。
 */

type RecordedCall = { kind: "eval" | "fix"; value: string };
type FakeApi = ReturnType<typeof createFakeApi>;

let calls: RecordedCall[] = [];
let created: FakeGGBApplet[] = [];

function createFakeApi() {
  return {
    evalCommand: vi.fn((command: string) => {
      calls.push({ kind: "eval", value: command });
      return true;
    }),
    // 画面上只有 A 一个点：B 已经被新脚本删掉，恢复时不能又把它建出来。
    getAllObjectNames: vi.fn(() => ["A"]),
    getObjectType: vi.fn(() => "point"),
    isIndependent: vi.fn(() => true),
    isMoveable: vi.fn(() => true),
    setFixed: vi.fn((name: string) => {
      calls.push({ kind: "fix", value: name });
    }),
    registerClientListener: vi.fn(),
    unregisterClientListener: vi.fn(),
  };
}

/** 复刻 deployggb 的真实观察点：构造参数里的 appletOnLoad 在 inject 之后拿到 applet API。 */
class FakeGGBApplet {
  constructor(public options: { appletOnLoad: (api: FakeApi) => void }) {
    created.push(this);
  }

  inject(id: string): void {
    const host = document.getElementById(id);
    if (!host) throw new Error(`容器 ${id} 不存在`);
    host.appendChild(document.createElement("div"));
    this.options.appletOnLoad(api);
  }

  setSize = vi.fn();
}

let api: FakeApi;

beforeEach(() => {
  calls = [];
  created = [];
  api = createFakeApi();
  (window as unknown as { GGBApplet: unknown }).GGBApplet = FakeGGBApplet;
});

afterEach(() => {
  cleanup();
  delete (window as unknown as { GGBApplet?: unknown }).GGBApplet;
});

describe("GeoGebraApplet 全屏重建", () => {
  it("revision 变化时重新注入整个 applet 并重新回调 onReady", async () => {
    const onReady = vi.fn();
    const { rerender } = render(
      <GeoGebraApplet mode="geometry" height={400} locked={false} revision={0} onReady={onReady} />,
    );

    await waitFor(() => expect(onReady).toHaveBeenCalledTimes(1));
    expect(created).toHaveLength(1);

    // 全屏/退出全屏都会把令牌 +1；容器尺寸已由 CSS 落到 DOM，注入时量到的是新尺寸。
    rerender(<GeoGebraApplet mode="geometry" height={400} locked={false} revision={1} onReady={onReady} />);

    await waitFor(() => expect(onReady).toHaveBeenCalledTimes(2));
    expect(created).toHaveLength(2);
  });

  it("重建重跑时按原坐标恢复自由点，且恢复发生在锁定之前", async () => {
    const ref = createRef<GeoGebraHandle>();
    const onReady = vi.fn();
    render(<GeoGebraApplet ref={ref} mode="geometry" height={400} locked={false} onReady={onReady} />);
    await waitFor(() => expect(onReady).toHaveBeenCalled());
    calls = [];

    await act(async () => {
      await ref.current?.run(
        ["A = (0, 0)"],
        undefined,
        [{ name: "A", x: 1.5, y: 2 }, { name: "B", x: 3, y: 4 }],
      );
    });

    expect(api.evalCommand).toHaveBeenCalledWith("A = (1.5, 2)");
    expect(api.evalCommand).not.toHaveBeenCalledWith("B = (3, 4)");

    // 顺序即语义：先恢复、后 setFixed 锁定。
    const restoredAt = calls.findIndex((call) => call.kind === "eval" && call.value === "A = (1.5, 2)");
    const lockedAt = calls.findIndex((call) => call.kind === "fix" && call.value === "A");
    expect(restoredAt).toBeGreaterThan(-1);
    expect(lockedAt).toBeGreaterThan(restoredAt);
  });

  it("没有恢复点时行为不变（脚本跑完直接锁定）", async () => {
    const ref = createRef<GeoGebraHandle>();
    const onReady = vi.fn();
    render(<GeoGebraApplet ref={ref} mode="geometry" height={400} locked={false} onReady={onReady} />);
    await waitFor(() => expect(onReady).toHaveBeenCalled());
    calls = [];

    await act(async () => {
      await ref.current?.run(["A = (0, 0)"]);
    });

    expect(api.evalCommand).toHaveBeenCalledTimes(1);
    expect(api.evalCommand).toHaveBeenCalledWith("A = (0, 0)");
    expect(calls.some((call) => call.kind === "fix" && call.value === "A")).toBe(true);
  });
});
