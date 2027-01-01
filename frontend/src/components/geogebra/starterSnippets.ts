import type { GeoGebraMode } from "./script";

export type GeoGebraStarterSnippet = {
  title: string;
  mode: GeoGebraMode;
  code: string;
  description?: string;
};

/**
 * 工作台的内置示例。
 *
 * ⚠️ 示例里的命令必须按画布模式挑：GeoGebra 的「函数图形」用的是精简版图形计算器，
 * 命令集比完整版小。实测（deployggb.js + appName:"graphing"，2026-12-08）：
 *
 *   f(x) = 0.2x^3 - x            → true
 *   A = (1.5, f(1.5))            → true
 *   tangent = Tangent(A, f)      → false   ← 图形计算器没有 Tangent 命令
 *   point = Point(f)             → true
 *
 * 同样四行在 classic / geometry / 3d 模式下全部为 true，说明失败的是模式而不是语法。
 * 所以「函数与切线」保留在函数图形模式，改用「过 A 点、斜率为 f'(1.5) 的直线」等价表达切线
 * （Line + 导数撇号表达式在图形计算器里都可用，实测 true）。
 * 换命令前先在对应模式里跑一遍，否则表现为「画布少了一条线」这种没有任何报错的静默失败。
 */
export const STARTER_SNIPPETS: GeoGebraStarterSnippet[] = [
  { title: "矩形与圆", mode: "geometry", code: "A = (0, 0)\nB = (3, 0)\nC = (3, 4)\nD = (0, 4)\npoly = Polygon(A, B, C, D)\ncircle = Circle(A, 2)\nlabel = Text(\"矩形与圆\", (0, 5))\n" },
  { title: "三角形中线", mode: "geometry", code: "A = (-3, 0)\nB = (3, 0)\nC = (1, 4)\ntriangle = Polygon(A, B, C)\nM = Midpoint(B, C)\nmedian = Segment(A, M)\n" },
  // 图形计算器没有 Tangent 命令（见上方说明），切线用过 A、斜率 f'(1.5) 的直线表达。
  { title: "函数与切线", mode: "graphing", code: "f(x) = 0.2x^3 - x\nA = (1.5, f(1.5))\ntangent = Line(A, A + (1, f'(1.5)))\npoint = Point(f)\n" },
  { title: "平移与旋转", mode: "geometry", code: "A = (0, 0)\nB = (2, 1)\nC = (1, 3)\npoly = Polygon(A, B, C)\nshifted = Translate(poly, (3, 1))\nrotated = Rotate(poly, 45°, A)\n" },
  {
    title: "正方体与内切球",
    mode: "3d",
    description: "构造边长为 4 的空间正方体与其中心内切球。",
    code: "A = (0, 0, 0)\nB = (4, 0, 0)\ncube = Cube(A, B)\nO = (2, 2, 2)\nsphere = Sphere(O, 2)\n",
  },
  {
    title: "三棱锥与截面",
    mode: "3d",
    description: "以三角形为底面搭建三棱锥，并连接三条侧棱中点生成平行截面。",
    code: "A = (0, 0, 0)\nB = (4, 0, 0)\nC = (1, 3.5, 0)\nD = (1.5, 1.2, 4)\nbase = Polygon(A, B, C)\npyramid = Pyramid(base, D)\nM = Midpoint(A, D)\nN = Midpoint(B, D)\nP = Midpoint(C, D)\nsection = Polygon(M, N, P)\n",
  },
  {
    title: "二次函数参数探索",
    mode: "graphing",
    description: "通过 a、b、c 标量参数实时调整抛物线开口、对称轴、顶点与零点。",
    code: "a = 0.5\nb = -1\nc = -2\nf(x) = a*x^2 + b*x + c\nvx = -b / (2*a)\nV = (vx, f(vx))\naxis = Line(V, V + (0, 1))\nr1 = Root(f)\n",
  },
  {
    title: "圆的切线与垂径",
    mode: "classic",
    description: "综合展示圆上一点的切线以及过圆心和弦中点的垂径关系。",
    code: "O = (0, 0)\nc = Circle(O, 3)\nP = (3, 0)\nt = Tangent(P, c)\nA = (0, 3)\nB = (2.4, 1.8)\nchord = Segment(A, B)\nM = Midpoint(A, B)\nperp = Line(O, M)\n",
  },
];

export const CANVAS_MODES: Array<{ id: GeoGebraMode; label: string; description: string }> = [
  { id: "geometry", label: "平面几何", description: "适合点、线、多边形和圆的构造。" },
  { id: "3d", label: "立体几何", description: "适合空间关系与三维图形观察。" },
  { id: "graphing", label: "函数图形", description: "适合函数、曲线和参数变化。" },
  { id: "classic", label: "综合工作台", description: "适合混合几何与函数探索。" },
];

export const DEFAULT_CODE = STARTER_SNIPPETS[0].code;
