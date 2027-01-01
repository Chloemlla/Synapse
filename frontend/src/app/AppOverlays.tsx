import React from 'react';
import { useReducedMotion } from 'framer-motion';
import { cn } from '../utils/cn';
import { studioPrimaryButtonClassName } from '../components/studioTheme';

// 背景粒子组件
export const BackgroundParticles: React.FC = React.memo(() => {
  const [isDocVisible, setIsDocVisible] = React.useState(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true,
  );

  // 生成粒子（只计算一次）
  const particles = React.useMemo(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const h = typeof window !== 'undefined' ? window.innerHeight : 800;

    // 根据屏幕尺寸自适应数量，尽量减小 DOM 数量
    const isMobile = w < 768;
    const count = isMobile ? 8 : 14; // 原为 20

    return Array.from({ length: count }, (_, i) => {
      const x0 = Math.random() * w;
      const y0 = Math.random() * h;
      const x1 = Math.random() * w;
      const y1 = Math.random() * h;
      return {
        id: i,
        x: x0,
        y: y0,
        dx: x1 - x0,
        dy: y1 - y0,
        duration: Math.random() * 16 + 12, // 原为 [10,30]，略微收敛以降低刷新感知
      };
    });
  }, []);

  // 页面可见性变化时暂停/恢复动画（降低后台标签页的资源占用）
  React.useEffect(() => {
    const onVisible = () => setIsDocVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden pointer-events-none z-0">
      {/* 全局 keyframes（CSS 动画，避免 JS 每帧计算，降低开销） */}
      <style>
        {`
          @keyframes particleMove {
            0% { transform: translate(0, 0); opacity: 0.25; }
            50% { opacity: 0.35; }
            100% { transform: translate(var(--dx), var(--dy)); opacity: 0.25; }
          }
        `}
      </style>
      {particles.map((p) => (
        <div
          key={p.id}
          className="absolute w-2 h-2 bg-slate-300 rounded-full"
          style={{
            left: `${p.x}px`,
            top: `${p.y}px`,
            // 使用 CSS 变量传递偏移量，配合统一的 keyframes
            // 避免为每个粒子生成独立的 keyframes
            ['--dx' as any]: `${p.dx}px`,
            ['--dy' as any]: `${p.dy}px`,
            animation: `particleMove ${p.duration}s linear infinite`,
            animationPlayState: isDocVisible ? 'running' : 'paused',
            willChange: 'transform, opacity',
            opacity: 0.3,
          }}
        />
      ))}
    </div>
  );
});

// 水印组件（满屏铺满）
export const WatermarkOverlay: React.FC = React.memo(() => {
  const [isDocVisible, setIsDocVisible] = React.useState(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true,
  );
  const prefersReduced = useReducedMotion();

  // 生成水印网格（只在初次渲染计算一次，避免在窗口缩放时大规模重排）
  const watermarks = React.useMemo(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 1200;
    // 根据屏幕大小控制密度，减少 DOM 数量
    const isMobile = w < 768;
    const cols = isMobile ? 10 : 16; // 原为 20
    const rows = isMobile ? 7 : 10; // 原为 14

    const items: Array<{ id: number; left: string; top: string; rotate: number }> = [];
    let id = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        items.push({
          id: id++,
          left: `${(c + 0.5) * (100 / cols)}%`,
          top: `${(r + 0.5) * (100 / rows)}%`,
          rotate: Math.random() * 20 - 10,
        });
      }
    }
    return items;
  }, []);

  // 页面可见性变化时暂停/恢复动画
  React.useEffect(() => {
    const onVisible = () => setIsDocVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  const playState = isDocVisible && !prefersReduced ? 'running' : 'paused';

  return (
    <div className="fixed inset-0 z-[99999] pointer-events-none overflow-hidden backdrop-blur-sm">
      {/* 斜向条纹遮罩层 */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'repeating-linear-gradient(45deg, rgba(255,0,0,0.18) 0px, rgba(255,0,0,0.18) 10px, transparent 10px, transparent 22px)',
          backgroundSize: '200px 200px',
          animation: prefersReduced ? 'none' : 'wmScroll 12s linear infinite',
          animationPlayState: playState as any,
          mixBlendMode: 'multiply',
        }}
      />
      {/* 水平细线遮罩层 */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(0,0,0,0.08) 0px, rgba(0,0,0,0.08) 1px, transparent 1px, transparent 6px)',
          animation: prefersReduced ? 'none' : 'wmScrollY 14s linear infinite',
          animationPlayState: playState as any,
          mixBlendMode: 'multiply',
        }}
      />
      {watermarks.map((wm) => (
        <div
          key={wm.id}
          className="absolute text-rose-500/40 font-bold select-none whitespace-nowrap"
          style={{
            left: wm.left,
            top: wm.top,
            transform: `translate(-50%, -50%) rotate(${wm.rotate}deg)`,
            fontSize: typeof window !== 'undefined' && window.innerWidth < 768 ? '14px' : '16px',
            animation: prefersReduced ? 'none' : 'wmJitter 3s ease-in-out infinite alternate',
            animationDelay: `${(wm.id % 7) * 0.15}s`,
            animationPlayState: playState as any,
          }}
        >
          Copyright Individual Developer SynapticArch
        </div>
      ))}
      <style>
        {`
          @keyframes wmScroll {
            0% { background-position: 0 0; }
            100% { background-position: 400px 400px; }
          }
          @keyframes wmScrollY {
            0% { background-position: 0 0; }
            100% { background-position: 0 300px; }
          }
          @keyframes wmJitter {
            0% { transform: translate(-50%, -50%) rotate(-6deg); opacity: 0.9; }
            100% { transform: translate(-50%, -50%) rotate(6deg); opacity: 1; }
          }
        `}
      </style>
    </div>
  );
});

// ErrorBoundary 组件
export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error?: Error }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error) {
    // 记录错误但不暴露敏感信息
    console.error('React Error Boundary caught an error:', error);
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    // 可以在这里发送错误报告到监控服务
    console.error('Error caught by boundary:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white/80 p-8 shadow-sm backdrop-blur-xl">
            <div className="w-20 h-20 mx-auto mb-6 bg-rose-50 rounded-2xl flex items-center justify-center">
              <svg
                className="w-12 h-12 text-rose-500"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                />
              </svg>
            </div>
            <h2 className="text-2xl font-semibold text-center text-slate-900 mb-4">页面加载失败</h2>
            <p className="text-slate-600 text-center mb-8">
              抱歉，页面出现了一些问题。请尝试刷新页面或稍后重试。
            </p>
            <button
              type="button"
              onClick={() => {
                try {
                  window.location.reload();
                } catch (error) {
                  console.error('页面刷新失败:', error);
                  this.setState({ hasError: false });
                }
              }}
              className={cn(studioPrimaryButtonClassName, 'w-full')}
            >
              刷新页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
