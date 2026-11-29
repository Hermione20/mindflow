# MindFlow · 液态玻璃思维脑图（DEMO）

一个以 **视觉场景记忆** 为核心目标的脑图前端 DEMO。节点采用液态玻璃质感，配合弹簧物理、镜面高光、流动连线和粒子爆发，让「发散想法」这件事本身具有强烈的画面感和情绪记忆点。

---

## 快速开始

```bash
npm install
npm run dev
```

浏览器打开终端提示的地址（默认 <http://localhost:5173>）。

生产构建：

```bash
npm run build
```

---

## 操作方式

| 操作 | 效果 |
| --- | --- |
| 单击节点 | 切换聚焦态；同时在设置面板显示该节点的专属材质编辑器 |
| 双击节点空白处 | 新增子节点 |
| 双击文字 / 选中后 F2 | 直接编辑节点内容 |
| 拖拽节点 | 弹簧跟随；拖父节点时子树会像尾巴一样流动跟随 |
| 拖拽节点右下角 ◢ | 单独调整该节点大小 |
| 拖拽空白处 | 平移画布 |
| 滚轮 | 以鼠标为中心缩放 |
| Enter / Delete / L / F / H | 新增 / 删除 / 整理 / 归位 / 显示隐藏连线 |
| Ctrl + S | 导出 JSON |

### 外观设置（右上角齿轮图标）

- **连接线**：一键显示/隐藏全部连线，也可单独关闭流动光点
- **节点大小**：滑块统一缩放所有节点（60%–180%）
- **背景图**：内置 4 款本地优化 WebP 预设（CC0，来自 StyleKit 示例场景），也可粘贴任意图片直链或 CSS `url(...)`，并可调节不透明度
  - 图片先预加载解码完成再切换，双层交叉淡入；失败或超时自动保留当前背景
  - 首次打开设置时静默预载内置图片，切换几乎瞬时

> 背景灵感参考：[Liquid Glass 样式库](https://www.stylekit.top/styles/liquid-glass/showcase#essentials)

### 每节点自定义材质（StyleKit Liquid Glass 参数）

选中节点后，设置面板的「节点样式」区会显示它的专属编辑器：

- **5 种预设**：清透 / 柔雾 / 色散 / 胶囊 / 实体，对应 StyleKit showcase 的四种 finish 加一个稳定阅读面
- **6 个材质参数**：`light`（高光）、`refraction`（折射）、`depth`（曲率）、`dispersion`（色散）、`frost`（柔雾）、`spread`（边缘扩散），全部对齐 StyleKit `LiquidGlassSettings`（0–100）
- **圆角**（8–120px）、**着色浓度**（0–2×）、**文字策略**（自动 / 强制浅色 / 强制深色 / 分支强调色）
- **应用到所有节点**：一键把当前节点的样式铺开到整张脑图

所有样式写入节点模型 `style` 字段，随 JSON 导出/导入。

### 第一性原理：字体清晰 × 背景可见

`src/ui/contrast.js` 的 `optimizeSurface()` 把两者作为联合目标：

```
score = min(WCAG对比度, 6) × 0.62 + (1 − alpha^1.5) × 1.45
```

- **字体清晰**：候选文字色必须满足 WCAG 4.5:1；对比度封顶 6 避免过冲
- **背景可见**：着色 alpha 越低越好（惩罚按 `alpha^1.5` 增长），清透材质基础着色仅 2%
- **材质感知**：清透/柔雾/着色各有不同最低着色；实体模式固定纸白底 + 墨色字，不参与优化
- **小范围搜索**：在估算 alpha 附近扫描候选，选综合分最高的一组着色与文字色
- **文字策略覆盖**：可强制浅色/深色/强调色，满足个性化需求

### 节点材质与对比度自适应

节点样式按 Liquid Glass Style Reference 实现：

- **设计令牌**：Paper `#F3F2ED`、Ink `#202929`、Deep Sea `#25414A`、Salt Mist `#E4EFEB`、Glint `#FFFFFF`、Focus `#557B79`；System UI 字体、400/500/600 字重、8px 间距、24px 卡片圆角
- 约 1px 的**锥形渐变定向高光边**（`conic-gradient` + mask），模拟玻璃厚度
- **边缘折射层**：`feTurbulence` + `feDisplacementMap` SVG 滤镜作用于 `backdrop-filter`，配合径向遮罩只在边缘约 8–24px 扭曲背景，中心完全平坦；`clip-path` 裁掉滤镜的矩形边界
- 着色用 Salt Mist / Deep Sea Scene，分支身份仅用 2px 细色条表达，无霓虹描边或彩色辉光
- 中心轻模糊（9px）仅作兼容回退；按压 110ms 轻压、拖拽轻微横向拉伸、释放约 420ms 弹性归位
- 焦点用鼠尾草色 2px 清晰描边；支持 `prefers-reduced-motion` 与 `prefers-reduced-transparency`，不支持 `backdrop-filter` 时退回实色

**缩放同步**：`--node-scale`（全局）× `--node-local`（单节点）合成唯一 `--size-factor`，由 `.node__body` 的 `transform` 统一驱动盒子、字体、边框与高光，二者严格同比平滑缩放；拖拽手柄时关闭过渡保证跟手。

**常态透明与性能**：节点表面不做背景模糊（`backdrop-filter: none`），基础着色低至 2%，背景清晰可见；折光只发生在边缘。拖动期间自动关闭折射层绘制与对比度采样、缓存节点基准尺寸避免强制布局、用解析贝塞尔计算连线光点（不再每帧测量 SVG 路径）；松手注入 25% 瞬时速度产生轻微过冲回弹。文字颜色随背景主色相变化，对比度采样为 9 点、颜色带 0.25s 过渡。

对比度与文字颜色由 `src/ui/contrast.js` 自动处理：

1. 背景图加载后降采样为 160px 小画布并缓存像素
2. 按 `background-size: cover` 映射，采样每个节点中心与四角的 **RGB**，得到背景主色相与 WCAG 亮度
3. 在「浅色着色+深色文字」与「深色着色+浅色文字」间选择达到 **4.5:1** 所需着色浓度最小的一套
4. 以背景色相生成**互补色、分裂互补、邻近色、分支强调色**候选，在 HSL 明度轴上搜索，按「对比度（封顶 8）+ 色相和谐度」打分选出文字颜色——不再是简单黑白
5. 单击节点会把着色浓度提高 0.26 并持续保留，再次单击恢复；元信息使用同色相派生色，亮背景时面板同步切换配色

---

## 代码结构（学习路线）

```
mindflow/
├── index.html               # 页面骨架：舞台、工具栏、帮助弹窗
├── vite.config.js
├── src/
│   ├── main.js              # 入口：编排模型、视图、交互与主循环
│   ├── config.js            # ⭐ 所有可调参数：配色 / 弹簧系数 / 相机 / 初始数据
│   ├── core/
│   │   ├── mindmap.js       # 数据模型：节点树、增删改、辐射布局、序列化（无 DOM）
│   │   └── physics.js       # 弹簧积分器 + 相机（纯数学，易单独调试）
│   ├── ui/
│   │   ├── nodeView.js      # 节点 DOM 创建 / 同步 / 逐帧渲染
│   │   ├── linkLayer.js     # SVG 贝塞尔连线 + 流动光点
│   │   ├── effects.js       # 涟漪 / 粒子爆发
│   │   └── interactions.js  # 拖拽 / 平移 / 缩放 / 编辑 / 快捷键
│   └── styles/
│       ├── theme.css        # 设计变量、环境背景、玻璃面板
│       ├── glass.css        # 节点玻璃质感与连线样式
│       └── motion.css       # 所有关键帧动画（调节“灵动感”的集中地）
└── public/favicon.svg
```

### 建议阅读顺序

1. `config.js` — 先看有哪些旋钮可以拧。
2. `core/mindmap.js` — 理解数据如何组织与布局。
3. `core/physics.js` — 理解弹簧公式与相机变换。
4. `main.js` — 看整条数据如何串起来。
5. `ui/*` — 最后看视图与交互细节。

---

## 想做出自己的变化？

- **更弹**：调低 `config.js` 中 `PHYSICS.damping`，或提高 `stiffness`。
- **更梦幻**：修改 `theme.css` 里 `.orb` 的颜色与模糊半径。
- **玻璃更厚**：提高 `glass.css` 中 `backdrop-filter: blur(...)` 和白色渐变透明度。
- **换配色**：只改 `config.js` 的 `PALETTE` 数组即可全局生效。
- **改布局算法**：替换 `mindmap.js` 的 `layout()`，例如改成力导向或水平树。

---

## 版本记录

本仓库使用 Git 记录每次迭代。建议提交节奏：

```bash
git add .
git commit -m "feat: 添加节点呼吸光环"
git push
```

> **网络环境说明**：如果 `git push` 因代理拦截 `github.com` 而失败（典型报错 `CONNECT tunnel failed` / `schannel`），
> 可使用仓库内置的 API 推送脚本（需已安装并登录 `gh` CLI）：
>
> ```bash
> npm run push -- "feat: 添加节点呼吸光环"
> ```
>
> 它通过 GitHub REST API 上传文件、创建提交并更新 `main`，效果等同于 `git push`。
