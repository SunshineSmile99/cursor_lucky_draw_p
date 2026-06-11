# 🎊 幸运抽奖 - LLD 详细设计文档

> 版本：v1.0  
> 最后更新：2026-06-08

---

## 1. 系统架构

### 1.1 架构总览

```
┌─────────────────────────────────────────────────────────────┐
│                        客户端 (Browser)                       │
│  ┌───────────────────────────────────────────────────────┐  │
│  │  HTML (index.html) + CSS (style.css) + JS (app.js)   │  │
│  │  - 三页 Tab 应用 + 抽奖页子 Tab                        │  │
│  │  - 无框架依赖                                         │  │
│  │  - 抽奖动画 (Slot Machine + Confetti)                 │  │
│  └──────────────┬────────────────────────────────────────┘  │
│                 │ HTTP/JSON                                 │
│                 ▼                                            │
│  ┌───────────────────────────────────────────────────────┐  │
│  │  Express Static Server                                │  │
│  │  - 静态文件托管 (public/)                              │  │
│  │  - 头像文件托管 (/avatars)                             │  │
│  └───────────────────────────────────────────────────────┘  │
└─────────────────────────┬───────────────────────────────────┘
                          │ HTTP REST API
                          ▼
┌─────────────────────────────────────────────────────────────┐
│                   后端 (Node.js + Express)                    │
│                                                              │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐      │
│  │  名单管理     │  │  头像管理     │  │  抽奖引擎     │      │
│  │  upload-roster│  │  upload-avatars│  │  Fisher-Yates│      │
│  │  participants│  │  sharp压缩    │  │  洗牌算法     │      │
│  │  shuffle     │  │  (800×800)   │  │  draw/:level │      │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘      │
│         │                 │                 │                │
│         ▼                 ▼                 ▼                │
│  ┌───────────────────────────────────────────────────────┐  │
│  │                     数据层                              │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │  │
│  │  │ participants │  │ prize-config │  │ draw-results │ │  │
│  │  │   .json      │  │   .json      │  │   .json      │ │  │
│  │  ├──────────────┤  ├──────────────┤  ├──────────────┤ │  │
│  │  │  名单数据     │  │  奖品配置     │  │  中奖记录     │ │  │
│  │  │  [{id,name,  │  │  [{level,    │  │  [{prizeName,│ │  │
│  │  │  hasAvatar}] │  │  name,count, │  │  winners[]}] │ │  │
│  │  │              │  │  batches}]   │  │              │ │  │
│  │  └──────────────┘  └──────────────┘  └──────────────┘ │  │
│  │  ┌──────────────┐  ┌──────────────┐                    │  │
│  │  │ config.json  │  │ draw-log.txt │                    │  │
│  │  │ {password,   │  │ 抽奖日志     │                    │  │
│  │  │  year}       │  │              │                    │  │
│  │  └──────────────┘  └──────────────┘                    │  │
│  └───────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

### 1.2 技术依赖

| 依赖 | 版本 | 用途 |
|------|------|------|
| express | ^4.21.0 | HTTP 服务框架 |
| multer | ^1.4.5-lts.1 | 文件上传处理 |
| xlsx | ^0.18.5 | Excel 文件解析 |
| sharp | ^0.x | 图片压缩（800×800 / 90% 质量） |
| cors | ^2.8.5 | 跨域支持 |
| pkg (dev) | ^5.8.1 | 打包为独立可执行文件 |

---

## 2. 目录结构

```
cursor_lucky_draw_p/
├── server.js                  # 后端入口 + 所有 API 路由
├── package.json               # 项目配置和依赖
├── public/                    # 前端静态文件
│   ├── index.html             # 主页面（三页 Tab + 子 Tab 结构）
│   ├── css/
│   │   └── style.css          # 全局样式（中国红主题）
│   ├── js/
│   │   └── app.js             # 前端逻辑（API 调用 + 动画 + 轮播）
│   └── img/
│       └── default.png        # 默认头像（无头像人员使用）
├── data/                      # 数据存储（运行时生成）
│   ├── participants.json      # 参与者名单
│   ├── prize-config.json      # 奖品配置
│   ├── draw-results.json      # 中奖记录
│   ├── config.json            # 系统配置（密码 + 年份）
│   └── draw-log.txt           # 抽奖日志
├── uploads/                   # 上传文件（运行时生成）
│   ├── avatars/               # 参与者头像图片（压缩后）
│   └── rosters/               # 上传的 Excel 临时文件
└── docs/                      # 文档
    ├── 需求文档.md
    └── LLD.md
```

---

## 3. 后端详细设计

### 3.1 数据模型

#### 参与者 (Participant)
```json
{
  "id": "string",        // 编号（仅内部使用，前端不显示）
  "name": "string",      // 姓名（UTF-8）
  "hasAvatar": boolean   // 是否有真实头像
}
```

#### 奖品配置 (Prize)
```json
{
  "level": 1,            // 奖项等级（数字，用于排序）
  "name": "特等奖",      // 奖项名称
  "count": 30,           // 中奖总人数
  "batches": 3,          // 分几批抽完
  "drawnCount": 10,      // 已抽人数（运行时维护）
  "winnersPerBatch": 10  // 每批人数（自动计算: ceil(count/batches)）
}
```

#### 中奖记录 (DrawResult)
```json
{
  "records": [
    {
      "level": 1,
      "prizeName": "特等奖",
      "batch": 1,
      "timestamp": "2024-12-31T10:30:00.000Z",
      "winners": [
        {
          "id": "001",
          "name": "张三",
          "avatarUrl": "/avatars/张三.jpg"
        }
      ]
    }
  ]
}
```

#### 系统配置 (Config)
```json
{
  "adminPassword": "admin123",
  "year": "2026"
}
```

### 3.2 API 接口定义

#### POST /api/login
| 字段 | 说明 |
|------|------|
| 请求体 | `{ "password": "string" }` |
| 成功响应 | `{ "success": true }` |
| 失败响应 | 401 `{ "success": false, "error": "密码错误" }` |

#### POST /api/upload-roster
| 字段 | 说明 |
|------|------|
| 请求体 | `multipart/form-data`，字段名 `file` |
| 成功 | `{ "success": true, "count": 100, "participants": [...] }` |
| 错误 | 400/500 `{ "error": "错误信息" }` |
| 限制 | 最大 10MB，仅支持 .xlsx/.xls/.csv |

**解析逻辑**：
1. 用 `xlsx.readFile()` 读取文件
2. 取第一个 Sheet
3. 检测第一行是否为表头（匹配中英文关键词）
4. 逐行解析，如果第一列是纯数字且有第二列，则第一列视为编号
5. 覆盖写入 `participants.json`
6. 扫描已有头像更新 `hasAvatar` 状态

#### POST /api/upload-avatars
| 字段 | 说明 |
|------|------|
| 请求体 | `multipart/form-data`，字段名 `avatars`，支持多文件 |
| 成功 | `{ "success": true, "uploaded": 50, "matched": 48, "matchedNames": [...] }` |
| 限制 | 仅支持 .jpg/.jpeg/.png/.gif，**无大小限制** |

**压缩逻辑**：
```
for each file:
  1. sharp(file).resize(800×800, fit: inside).jpeg(quality: 90) → file_tmp
  2. 删除原文件，重命名 tmp 为原文件名
  3. 压缩失败时保留原图
```

**匹配逻辑**：
```
for each file:
  1. 提取文件名（不含扩展名）
  2. participants.find(name.toLowerCase() === fname.toLowerCase())
  3. 匹配到则 counted++
```

#### GET /api/participants
- 返回所有参与者（含 `avatarUrl` 字段）
- 响应：`{ "participants": [...], "count": 100 }`

#### POST /api/prizes
| 字段 | 说明 |
|------|------|
| 请求体 | `{ "prizes": [{ level, name, count, batches }] }` |
| 成功 | `{ "success": true, "prizes": [...] }` |
| 校验 | 中奖总人数 ≤ 参与总人数，所有字段必填 |

#### GET /api/prizes
- 返回奖品配置 + 统计数据
- 响应：`{ "prizes": [...], "stats": { total, won, remaining } }`

#### POST /api/draw/:level
| 字段 | 说明 |
|------|------|
| 路径参数 | `level` - 奖项等级 |
| 成功 | `{ "success": true, "winners": [...], "prizeName": "...", ... }` |
| 错误 | 400 `{ "error": "该奖项已全部抽完" }` |
| 错误 | 400 `{ "error": "所有参与者都已中奖" }` |

**抽奖核心逻辑**：
```
1. 读取 prize-config.json → 找到对应 level 的奖项
2. 读取 draw-results.json → 收集所有已中奖 ID
3. 从 participants 中过滤掉已中奖者 → 得到奖池 eligible[]
4. 计算本次抽取人数 = min(winnersPerBatch, remaining, eligible.length)
5. Fisher-Yates 洗牌算法:
   for i from eligible.length-1 to 1:
     j = random(0, i)
     swap(eligible[i], eligible[j])
6. 取前 batchSize 个为中奖者
7. 更新 prize.drawnCount
8. 写入 draw-results.json
9. 追加 draw-log.txt
```

#### POST /api/shuffle（新增）
| 字段 | 说明 |
|------|------|
| 请求体 | 无 |
| 成功 | `{ "success": true, "count": 100, "participants": [...] }` |
| 错误 | 400 `{ "error": "没有参与者可以重排" }` |

**逻辑**：对 `participants` 进行 Fisher-Yates 洗牌后保存，不影响已中奖记录。

#### GET /api/results
- 返回所有结果 + 未中奖者
- 响应：`{ "records": [...], "groupedByPrize": {...}, "nonWinners": [...], "stats": {...} }`

#### GET /api/export
- 下载 CSV 文件（`中奖名单.csv`）
- 字段：奖项,批次,编号,姓名
- 含 BOM 头（兼容 Excel UTF-8 编码）

#### POST /api/reset
- 清空所有数据文件、头像目录、Excel 目录

#### POST /api/change-password
| 字段 | 说明 |
|------|------|
| 请求体 | `{ "oldPassword": "...", "newPassword": "..." }` |
| 校验 | 新密码至少 4 位 |

#### GET /api/year（新增）
- 返回保存的年份
- 响应：`{ "year": "2026" }`

#### POST /api/year（新增）
| 字段 | 说明 |
|------|------|
| 请求体 | `{ "year": "2026" }` |
| 成功 | `{ "success": true, "year": "2026" }` |

### 3.3 头像检测逻辑

```javascript
function hasAvatarFile(name) {
  // 遍历 /avatars/ 下的所有文件
  // 将文件名（不含扩展名）与姓名做小写比较
  // 匹配返回 true，否则 false
}

function getAvatarUrl(name) {
  // 同上逻辑匹配文件
  // 找到 → 返回 /avatars/文件名
  // 没找到 → 返回 /img/default.png
}
```

**不区分大小写的匹配**：`path.parse(f).name.toLowerCase() === name.toLowerCase()`

---

## 4. 前端详细设计

### 4.1 页面结构

```
index.html
├── <header>                    # 顶部导航栏
│   ├── .logo                   # 🎊 幸运抽奖 [年份输入框]
│   └── <nav>                   # 三个 Tab 按钮
│       ├── ⚙️ 系统设置
│       ├── 🎰 开始抽奖 (默认激活)
│       └── 🏆 中奖名单
├── <main>
│   ├── #tab-setup              # 设置页（需密码验证）
│   │   ├── #setupLogin         # 管理员登录（Enter 触发）
│   │   └── #setupPanel         # 设置面板
│   │       ├── 上传名单        # Excel 上传 + 预览
│   │       ├── 上传头像        # 批量图片上传
│   │       ├── 奖品配置        # 动态行编辑 + 摘要
│   │       └── 管理操作        # 重置 + 修改密码
│   │
│   ├── #tab-draw               # 抽奖页（含子 Tab）
│   │   ├── .stats-bar          # 总人数 / 已中奖 / 剩余
│   │   ├── .draw-subnav        # 子 Tab 导航
│   │   │   ├── 🎰 抽奖
│   │   │   └── 👥 名单浏览 / 🔀 随机重排
│   │   ├── #sub-draw-main      # 子 Tab: 奖项卡片网格
│   │   └── #sub-draw-list      # 子 Tab: 参与者分页浏览
│   │       ├── .browser-header # 标题 + 自动循环 + 随机重排按钮
│   │       ├── .browser-grid   # 2×2 网格，带头像+姓名
│   │       ├── .browser-nav    # 翻页按钮 + 页码
│   │       └── .browser-person-placeholder  # 空白占位格
│   │
│   └── #tab-results            # 结果页
│       ├── .stats-bar + 导出按钮
│       └── #resultsContent     # 奖项分组中奖列表 + 未中奖
│
└── #drawModal                  # 抽奖弹窗（全屏遮罩）
    ├── .modal-overlay          # 半透明背景
    └── #drawAnimationContainer # 动画/结果动态渲染
```

### 4.2 配色方案

| CSS 变量 | 值 | 用途 |
|----------|-----|------|
| `--red` | `#E60000` | 中国红主色，导航栏/卡片 |
| `--red-dark` | `#B30000` | 渐变暗部 |
| `--red-glow` | `#FF1A1A` | 高光 |
| `--gold` | `#ffd700` | 高亮文字、边框、按钮 |
| `--gold-light` | `#ffe88a` | 文字高亮 |
| `--gold-dark` | `#c99500` | 按钮渐变 |
| `--bg-dark` | `#1a0a0a` | 页面背景 |
| `--bg-card` | `#2d1215` | 设置/结果卡片背景 |
| `--text` | `#f0e6d3` | 主要文字（暖白） |
| `--text-dim` | `#b89470` | 次要文字（浅金褐） |
| `--text-on-red` | `#1a0505` | **红色卡片上的文字** |
| `--text-on-red-dim` | `rgba(26,5,5,0.6)` | **红色卡片上辅助文字** |

### 4.3 抽奖动画流程

```
用户点击"抽取"按钮
        │
        ▼
POST /api/draw/:level  →  获取中奖名单
        │
        ▼
弹窗显示滚动动画界面（每张卡片显示 "???"）
        │
        ▼
GET /api/participants  →  获取所有人名+头像（用于滚动）
        │
        ▼
启动 setInterval (100ms/帧)
  │
  ├── 每帧为每个卡片随机显示一个人名+头像
  │    （卡片从右到左依次揭晓）
  │
  ├── 到达揭晓帧 → 卡片定格，显示实际中奖人
  │    边框变金色，背景变红，播放 winnerPop 弹入动画
  │
  └── 所有卡片揭晓完成
        │
        ▼
停止动画 → 显示结果页面
- 中奖者卡片（大头像 280px + 姓名）
- 触发 confetti 礼花效果（Canvas，持续 4 秒）
- "确认"按钮关闭弹窗
```

### 4.4 参与者浏览轮播逻辑

```
点击"自动循环抽奖名单"按钮
        │
        ▼
toggleBrowserAutoPlay()
  ├── 如果正在播放 → 停止（clearInterval）
  │    按钮文字恢复为 "▶ 自动循环抽奖名单"
  └── 如果已停止 → 开始 setInterval(2000ms)
       按钮文字变为 "⏸ 停止循环"
        │
        ▼
每 2 秒执行:
  ├── 如果 browserPage < totalPages → browserPage++
  └── 如果 browserPage >= totalPages → browserPage = 1
        │
        ▼
  调用 renderBrowserPage() 刷新网格
  - 每页固定 4 个格子（不足的自动补空白占位格）
  - 翻页按钮位置固定不变
```

### 4.5 异步调用设计

| 调用点 | 方法 | 防重复/状态管理 |
|--------|------|----------------|
| Tab 切换 | `switchTab()` | 自动刷新数据，停止轮播 |
| 子 Tab 切换 | `switchDrawSubtab()` | 停止轮播，按子 Tab 加载 |
| 上传 Excel | `uploadRoster()` | input 清空，不可重复提交 |
| 上传头像 | `uploadAvatars()` | 同上 |
| 保存奖品 | `savePrizes()` | 表单验证后再提交 |
| 点击抽取 | `startDraw()` | `currentAnimationTimer` 清理前一动画 |
| 重置数据 | `resetAll()` | confirm 对话框确认 |
| 修改密码 | `changePassword()` | 表单验证 |
| 随机重排 | `shuffleParticipants()` | 按钮禁用 + 显示"重排中" |
| 自动循环 | `toggleBrowserAutoPlay()` | `browserAutoTimer` 状态控制 |
| 手动翻页 | `changePage()` | 重启轮播定时器（不改变按钮状态） |

---

## 5. 文件存储设计

### 5.1 JSON 文件格式

**participants.json**
```json
[
  { "id": "001", "name": "张三", "hasAvatar": true },
  { "id": "002", "name": "李四", "hasAvatar": false }
]
```

**prize-config.json**
```json
[
  { "level": 1, "name": "特等奖", "count": 10, "batches": 2, "drawnCount": 5, "winnersPerBatch": 5 },
  { "level": 2, "name": "一等奖", "count": 30, "batches": 3, "drawnCount": 0, "winnersPerBatch": 10 }
]
```

**draw-results.json**
```json
{
  "records": [
    {
      "level": 1,
      "prizeName": "特等奖",
      "batch": 1,
      "timestamp": "2024-12-31T10:30:00.000Z",
      "winners": [{ "id": "001", "name": "张三", "avatarUrl": "/avatars/张三.jpg" }]
    }
  ]
}
```

**config.json**
```json
{
  "adminPassword": "admin123",
  "year": "2026"
}
```

### 5.2 头像文件存储

```
uploads/avatars/
├── 张三.jpg       # 上传时自动压缩到 800×800，JPEG 质量 90%
├── 李四.png       # 保留原始扩展名
├── 王五.jpeg
└── ...
```

---

## 6. pkg 打包配置

### 6.1 打包脚本

```json
{
  "scripts": {
    "build:mac": "pkg server.js --targets node18-macos-x64 --output LuckyDraw-Mac",
    "build:win": "pkg server.js --targets node18-win-x64 --output LuckyDraw-Win.exe",
    "build:linux": "pkg server.js --targets node18-linux-x64 --output LuckyDraw-Linux"
  }
}
```

### 6.2 路径适配

```javascript
// pkg 打包后 process.execPath 是可执行文件路径
// 数据文件存在可执行文件同级目录
const isPackaged = typeof process.pkg !== 'undefined';
const BASE_DIR = isPackaged ? path.dirname(process.execPath) : __dirname;
```

---

## 7. 安全设计

| 方面 | 措施 |
|------|------|
| 管理权限 | 密码验证（默认 admin123，支持修改） |
| 抽奖公平性 | 服务端 Fisher-Yates 洗牌，前端不可干预 |
| 不重复中奖 | 每次抽奖前收集所有已中奖 ID 过滤奖池 |
| 数据可追溯 | 每次抽奖写入日志文件（时间/奖项/中奖者） |
| 文件上传 | 限制扩展名，防止恶意文件 |
| 图片处理 | 上传后压缩，防止超大图片攻击 |

---

## 8. 性能分析

### 8.1 时间复杂度

| 操作 | 复杂度 | 说明 |
|------|--------|------|
| Fisher-Yates 洗牌 | O(n) | n = 剩余人数，9000 人约 0.1ms |
| 头像匹配 | O(n × m) | n = 参与者数，m = 文件数 |
| JSON 读写 | O(n) | 单次读写 < 1ms（9000 条） |
| Sharp 压缩 | O(1) | 固定 800×800 分辨率 |

### 8.2 存储空间预估（更新版）

| 数据 | 每项大小 | 9000 人总计 |
|------|---------|------------|
| participants.json | ~150 bytes/人 | ~1.3 MB |
| 奖品配置 | ~1 KB | ~1 KB |
| 中奖记录 | ~200 bytes/条 | ~100 KB |
| 压缩头像（800×800/90%） | ~80 KB/张 | **~720 MB** |
| 头像（无压缩） | ~500 KB/张 | ~4.5 GB |

**结论**：头像压缩节省约 84% 的磁盘空间（相比 200×200/80% 节省 94%）。

---

## 9. 边界处理

### 9.1 抽奖结束条件
- 所有奖项的 `drawnCount >= count` → 所有按钮变为 "✅ 已抽完"
- 奖池无人可抽（所有人都已中奖）→ 返回错误提示
- 某个奖项抽完 → 该按钮禁用，其他奖项继续

### 9.2 数据一致性
- 保存奖品配置时清空中奖记录（防止旧数据残留）
- 重置时删除所有文件（恢复到初始状态）
- 头像匹配不区分大小写（防止 Windows/macOS 文件系统差异）

### 9.3 异常恢复
- 图片压缩失败：保留原图，流程不中断
- JSON 文件损坏：系统启动时初始化为默认值
- 端口占用：默认 3000，可通过环境变量 `PORT` 修改
