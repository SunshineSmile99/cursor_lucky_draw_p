/**
 * ============================================================
 *  🎊 幸运抽奖系统 - 后端服务
 *  技术: Node.js + Express + Sharp + XLSX
 *  功能: Excel上传解析 / 头像上传压缩 / 奖品配置 / 抽奖 / 结果导出
 * ============================================================
 */

const express = require('express');  // Web 框架
const multer = require('multer');    // 文件上传处理
const xlsx = require('xlsx');        // Excel 文件解析
const path = require('path');        // 路径处理
const fs = require('fs');            // 文件系统
const cors = require('cors');        // 跨域支持
const sharp = require('sharp');      // 图片压缩

const app = express();

// ============================================================
// 路径配置（支持 pkg 打包后的可执行文件）
// 当打包为 exe/app 后，数据文件存在可执行文件所在目录
// ============================================================
const isPackaged = typeof process.pkg !== 'undefined';
const BASE_DIR = isPackaged ? path.dirname(process.execPath) : __dirname;
const PORT = process.env.PORT || 3000;           // 服务端口

const PUBLIC_DIR = path.join(__dirname, 'public');  // 前端静态文件
const DATA_DIR = path.join(BASE_DIR, 'data');        // 数据存储目录
const AVATAR_DIR = path.join(BASE_DIR, 'uploads', 'avatars');  // 头像存储
const ROSTER_DIR = path.join(BASE_DIR, 'uploads', 'rosters');  // Excel 上传临时目录

// 确保所有数据目录存在，不存在则创建
[DATA_DIR, AVATAR_DIR, ROSTER_DIR].forEach(dir => {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
});

// ============================================================
// 数据文件路径
//   - participants.json: 参与者名单（编号+姓名）
//   - prize-config.json: 奖品配置（等级/名称/人数/批次）
//   - draw-results.json: 中奖记录
//   - config.json: 系统配置（管理员密码）
// ============================================================
const PARTICIPANTS_FILE = path.join(DATA_DIR, 'participants.json');
const PRIZES_FILE = path.join(DATA_DIR, 'prize-config.json');
const RESULTS_FILE = path.join(DATA_DIR, 'draw-results.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

// ============================================================
// 初始化数据文件
// 首次运行时创建默认的数据文件
// ============================================================
function initDataFiles() {
    const defaults = {
        [CONFIG_FILE]: { adminPassword: 'admin123', year: '' },  // 默认密码 + 年份
        [PARTICIPANTS_FILE]: [],                            // 空名单
        [PRIZES_FILE]: [],                                  // 空奖品
        [RESULTS_FILE]: { records: [] }                     // 空结果
    };
    for (const [file, data] of Object.entries(defaults)) {
        if (!fs.existsSync(file)) {
            fs.writeFileSync(file, JSON.stringify(data, null, 2));
        }
    }
}
initDataFiles();

// ============================================================
// 读写 JSON 辅助函数
// ============================================================
function readJSON(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}
function writeJSON(filePath, data) {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

// ============================================================
// 中间件
//   cors: 允许跨域请求
//   express.json: 解析 JSON 请求体
//   express.static: 托管前端静态文件和头像
// ============================================================
app.use(cors());
app.use(express.json({ limit: '50mb' }));        // 大 JSON 请求体支持
app.use(express.static(PUBLIC_DIR));              // 前端页面
app.use('/avatars', express.static(AVATAR_DIR));  // 头像图片访问

// ============================================================
// Multer 配置 - 文件上传
//   rosterUpload: Excel 花名册上传（单文件，10MB 限制）
//   avatarUpload: 头像上传（多文件，无大小限制）
// ============================================================
const rosterUpload = multer({
    storage: multer.diskStorage({
        destination: ROSTER_DIR,
        filename: (req, file, cb) => cb(null, 'roster' + path.extname(file.originalname))
    }),
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (['.xlsx', '.xls', '.csv'].includes(ext)) return cb(null, true);
        cb(new Error('只支持 .xlsx / .xls / .csv 格式'));
    },
    limits: { fileSize: 10 * 1024 * 1024 }  // 最大 10MB
});

const avatarUpload = multer({
    storage: multer.diskStorage({
        destination: AVATAR_DIR,
        filename: (req, file, cb) => cb(null, file.originalname)
    }),
    fileFilter: (req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        if (['.jpg', '.jpeg', '.png', '.gif'].includes(ext)) return cb(null, true);
        cb(new Error('只支持 .jpg / .jpeg / .png / .gif 格式'));
    }
    // 注意: 取消了 size 限制，用户可上传任意大小文件
    // 上传后系统会自动压缩到 200x200 以内
});

// ============================================================
// 辅助函数 - 头像检测
//   hasAvatarFile(name): 判断某人是否有真实头像
//   getAvatarUrl(name): 获取某人头像URL，没有则返回默认图片
//   enrichParticipants(list): 为参与者列表补充 avatarUrl
//   scanAvatars(): 扫描头像目录，更新名单中的 hasAvatar 状态
// ============================================================

/**
 * 判断某人是否有真实头像文件
 * 遍历头像目录，不区分大小写匹配文件名
 */
function hasAvatarFile(name) {
    if (!fs.existsSync(AVATAR_DIR)) return false;
    const files = fs.readdirSync(AVATAR_DIR);
    const lowerName = name.toLowerCase();
    return files.some(f => path.parse(f).name.toLowerCase() === lowerName);
}

/**
 * 获取某人的头像 URL
 * - 有真实头像 → 返回对应图片路径
 * - 无头像 → 返回默认图片 /img/default.png
 */
function getAvatarUrl(name) {
    if (!fs.existsSync(AVATAR_DIR)) return '/img/default.png';
    const files = fs.readdirSync(AVATAR_DIR);
    const lowerName = name.toLowerCase();
    for (const f of files) {
        if (path.parse(f).name.toLowerCase() === lowerName) {
            return `/avatars/${f}`;
        }
    }
    return '/img/default.png';
}

/**
 * 为参与者列表补充 avatarUrl 字段
 */
function enrichParticipants(participants) {
    return participants.map(p => ({
        ...p,
        avatarUrl: getAvatarUrl(p.name)
    }));
}

/**
 * 扫描头像目录，更新 participants 中的 hasAvatar 状态
 */
function scanAvatars() {
    const participants = readJSON(PARTICIPANTS_FILE);
    let changed = false;
    for (const p of participants) {
        const has = hasAvatarFile(p.name);
        if (p.hasAvatar !== has) {
            p.hasAvatar = has;
            changed = true;
        }
    }
    if (changed) writeJSON(PARTICIPANTS_FILE, participants);
    return participants;
}

// ============================================================
// API: 上传人员名单 (Excel)
// POST /api/upload-roster
// 接收 Excel/CSV 文件，解析出编号和姓名
// 支持自动识别表头，智能识别列顺序
// ============================================================
app.post('/api/upload-roster', rosterUpload.single('file'), (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: '请上传文件' });

        // 使用 xlsx 库读取 Excel
        const workbook = xlsx.readFile(req.file.path);
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const data = xlsx.utils.sheet_to_json(sheet, { header: 1 });

        // 可能的表头关键词（中英文）
        const HEADERS = ['姓名', '名字', '名称', '编号', '工号', '序号',
                         '员工编号', '员工号', 'name', 'id', 'number'];
        const participants = [];
        let autoId = 1;
        let startRow = 0;

        // 检测第一行是否为表头，自动跳过
        if (data.length > 0 && data[0].length > 0) {
            const first = String(data[0][0] || '').trim().toLowerCase();
            if (HEADERS.some(h => first === h || first.startsWith(h))) {
                startRow = 1;
            }
        }

        // 逐行解析
        for (let i = startRow; i < data.length; i++) {
            const row = data[i];
            if (!row || row.length === 0) continue;

            let name = String(row[0] || '').trim();
            let id = String(row[1] || '').trim();

            if (!name) continue;

            // 智能识别：如果第一列是纯数字且有第二列 → 第一列是编号
            if (/^\d+$/.test(name) && row[1]) {
                id = name;
                name = String(row[1]).trim();
            }

            // 没有编号时自动生成
            if (!id) id = String(autoId);

            participants.push({ id, name, hasAvatar: false });
            autoId++;
        }

        if (participants.length === 0) {
            return res.status(400).json({ error: '未能从文件中解析到有效姓名' });
        }

        // 保存到数据文件
        writeJSON(PARTICIPANTS_FILE, participants);

        // 扫描已有头像并更新状态
        const updated = scanAvatars();

        res.json({
            success: true,
            count: updated.length,
            participants: enrichParticipants(updated)
        });

    } catch (err) {
        console.error('Upload roster error:', err);
        res.status(500).json({ error: '文件解析失败: ' + err.message });
    }
});

// ============================================================
// API: 上传头像 (批量)
// POST /api/upload-avatars
// 支持一次上传多张图片，自动压缩到 200x200
// 文件名与参与者姓名匹配（不区分大小写）
// ============================================================
app.post('/api/upload-avatars', avatarUpload.array('avatars', 9999), async (req, res) => {
    try {
        const files = req.files || [];

        // 遍历所有上传的图片，用 sharp 自动压缩
        for (const file of files) {
            try {
                // 压缩到 800×800 以内（等比例缩放），JPEG 质量 90%
                await sharp(file.path)
                    .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
                    .jpeg({ quality: 90 })
                    .toFile(file.path + '_tmp');
                // 用压缩后的文件替换原文件
                fs.unlinkSync(file.path);
                fs.renameSync(file.path + '_tmp', file.path);
            } catch (sharpErr) {
                // 压缩失败时不影响流程，保留原图
                console.warn('压缩失败(保留原图):', file.originalname, sharpErr.message);
            }
        }

        // 刷新头像状态
        scanAvatars();

        // 匹配头像和参与者（不区分大小写）
        const participants = readJSON(PARTICIPANTS_FILE);
        let matched = 0;
        const matchedNames = [];

        for (const file of files) {
            const fname = path.parse(file.originalname).name;
            const p = participants.find(x => x.name.toLowerCase() === fname.toLowerCase());
            if (p) {
                matched++;
                matchedNames.push(fname);
            }
        }

        scanAvatars(); // 再次刷新状态

        res.json({
            success: true,
            uploaded: files.length,   // 上传总数
            matched,                  // 成功匹配人数
            matchedNames              // 匹配到的姓名列表
        });

    } catch (err) {
        console.error('Upload avatars error:', err);
        res.status(500).json({ error: '头像上传失败: ' + err.message });
    }
});

// ============================================================
// API: 获取所有参与者
// GET /api/participants
// 返回完整参与者列表（含头像信息）
// ============================================================
app.get('/api/participants', (req, res) => {
    try {
        const participants = scanAvatars();
        res.json({
            participants: enrichParticipants(participants),
            count: participants.length
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// API: 随机重排参与者名单
// POST /api/shuffle
// 使用 Fisher-Yates 算法打乱 participants 的顺序
// 不影响已中奖记录，只改变显示和后续抽取的遍历顺序
// ============================================================
app.post('/api/shuffle', (req, res) => {
    try {
        const participants = readJSON(PARTICIPANTS_FILE);
        if (participants.length === 0) {
            return res.status(400).json({ error: '没有参与者可以重排' });
        }

        // Fisher-Yates 洗牌
        for (let i = participants.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [participants[i], participants[j]] = [participants[j], participants[i]];
        }

        writeJSON(PARTICIPANTS_FILE, participants);
        scanAvatars(); // 刷新头像状态

        res.json({
            success: true,
            count: participants.length,
            participants: enrichParticipants(participants)
        });

    } catch (err) {
        console.error('Shuffle error:', err);
        res.status(500).json({ error: '重排失败: ' + err.message });
    }
});

// ============================================================
// API: 保存奖品配置
// POST /api/prizes
// 接收奖项数组：等级 / 名称 / 中奖人数 / 分几批抽完
// 校验中奖总人数不超过参与总人数
// ============================================================
app.post('/api/prizes', (req, res) => {
    try {
        const prizes = req.body.prizes;
        if (!prizes || !Array.isArray(prizes) || prizes.length === 0) {
            return res.status(400).json({ error: '请设置至少一个奖项' });
        }

        // 检查是否已上传参与者名单
        const participants = readJSON(PARTICIPANTS_FILE);
        if (participants.length === 0) {
            return res.status(400).json({ error: '请先上传参与者名单' });
        }

        // 校验每个奖项的字段完整性
        let totalWinners = 0;
        for (const p of prizes) {
            if (!p.level || !p.name || !p.count || !p.batches) {
                return res.status(400).json({ error: '每个奖项需要填写等级、名称、中奖人数和抽奖批次' });
            }
            totalWinners += p.count;
        }

        // 中奖总数不能超过参与人数
        if (totalWinners > participants.length) {
            return res.status(400).json({
                error: `中奖总人数 (${totalWinners}) 超过参与总人数 (${participants.length})`
            });
        }

        // 初始化每个奖项的抽奖状态（已抽数量、每批人数）
        for (const p of prizes) {
            p.drawnCount = 0;
            p.winnersPerBatch = Math.ceil(p.count / p.batches);
        }

        writeJSON(PRIZES_FILE, prizes);

        // 保存新配置时清空中奖记录
        writeJSON(RESULTS_FILE, { records: [] });

        res.json({ success: true, prizes });

    } catch (err) {
        res.status(500).json({ error: '保存配置失败: ' + err.message });
    }
});

// ============================================================
// API: 获取奖品配置 + 统计数据
// GET /api/prizes
// 返回奖品列表和统计数据（总人数/已中奖/剩余）
// ============================================================
app.get('/api/prizes', (req, res) => {
    try {
        const prizes = readJSON(PRIZES_FILE);
        const participants = readJSON(PARTICIPANTS_FILE);
        const results = readJSON(RESULTS_FILE);

        // 统计已中奖的 IDs
        const wonIds = new Set();
        for (const r of results.records) {
            for (const w of r.winners) wonIds.add(w.id);
        }

        res.json({
            prizes,
            stats: {
                total: participants.length,
                won: wonIds.size,
                remaining: participants.length - wonIds.size
            }
        });

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// API: 抽奖 - 抽取下一批
// POST /api/draw/:level
// 核心抽奖逻辑：
//   1. 排除已中奖的人
//   2. Fisher-Yates 洗牌算法随机抽取
//   3. 记录结果并写日志
//   4. 保证不重复中奖
// ============================================================
app.post('/api/draw/:level', (req, res) => {
    try {
        const level = parseInt(req.params.level);  // 奖项等级
        const prizes = readJSON(PRIZES_FILE);
        const participants = readJSON(PARTICIPANTS_FILE);
        const results = readJSON(RESULTS_FILE);

        // 查找对应奖项
        const prize = prizes.find(p => p.level === level);
        if (!prize) return res.status(404).json({ error: '未找到该奖项' });
        if (prize.drawnCount >= prize.count) {
            return res.status(400).json({ error: '该奖项已全部抽完' });
        }

        // 收集所有已中奖人的 ID（保证不重复中奖）
        const wonIds = new Set();
        for (const r of results.records) {
            for (const w of r.winners) wonIds.add(w.id);
        }

        // 剩余可抽奖池（排除已中奖者）
        const eligible = participants.filter(p => !wonIds.has(p.id));
        if (eligible.length === 0) {
            return res.status(400).json({ error: '所有参与者都已中奖' });
        }

        // 计算本次抽取人数（取每批人数/剩余名额/可抽人数的较小值）
        const remaining = prize.count - prize.drawnCount;
        const batchSize = Math.min(prize.winnersPerBatch, remaining, eligible.length);

        // === Fisher-Yates 洗牌算法 ===
        // 这是最经典的随机排列算法，每个位置选中的概率完全相等
        const shuffled = [...eligible];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        const winners = shuffled.slice(0, batchSize);

        // 更新奖项的已抽数量
        prize.drawnCount += batchSize;
        writeJSON(PRIZES_FILE, prizes);

        // 计算批次号
        const batchNum = prize.batches > 0
            ? Math.min(Math.ceil(prize.drawnCount / prize.winnersPerBatch), prize.batches)
            : 1;

        // 构造带头像的中奖数据
        const winnerData = winners.map(w => ({
            id: w.id,
            name: w.name,
            avatarUrl: getAvatarUrl(w.name)
        }));

        // 保存中奖记录
        results.records.push({
            level: prize.level,
            prizeName: prize.name,
            batch: batchNum,
            timestamp: new Date().toISOString(),
            winners: winnerData
        });
        writeJSON(RESULTS_FILE, results);

        // 追加日志到文本文件（方便事后追溯）
        const logLine = `[${new Date().toLocaleString()}] ${prize.name} 第${batchNum}批: ${winners.map(w => w.name).join(', ')}`;
        fs.appendFileSync(path.join(DATA_DIR, 'draw-log.txt'), logLine + '\n');

        res.json({
            success: true,
            winners: winnerData,         // 中奖者列表
            prizeName: prize.name,       // 奖项名称
            prizeLevel: prize.level,     // 奖项等级
            batch: batchNum,             // 当前批次
            batchSize,                   // 本次抽取人数
            drawnCount: prize.drawnCount,// 已抽总人数
            totalCount: prize.count,     // 该奖项总名额
            remainingParticipants: eligible.length - batchSize  // 奖池剩余人数
        });

    } catch (err) {
        console.error('Draw error:', err);
        res.status(500).json({ error: '抽奖失败: ' + err.message });
    }
});

// ============================================================
// API: 获取所有抽奖结果
// GET /api/results
// 返回：
//   - 完整中奖记录
//   - 按奖项分组
//   - 未中奖人员列表
//   - 统计数据
// ============================================================
app.get('/api/results', (req, res) => {
    try {
        const results = readJSON(RESULTS_FILE);
        const participants = readJSON(PARTICIPANTS_FILE);

        // 收集所有中奖者 ID
        const wonIds = new Set();
        for (const r of results.records) {
            for (const w of r.winners) wonIds.add(w.id);
        }

        // 未中奖人员（补集）
        const nonWinners = participants
            .filter(p => !wonIds.has(p.id))
            .map(p => ({ id: p.id, name: p.name, avatarUrl: getAvatarUrl(p.name) }));

        // 按奖项名称分组
        const grouped = {};
        for (const r of results.records) {
            if (!grouped[r.prizeName]) grouped[r.prizeName] = [];
            grouped[r.prizeName].push(r);
        }

        res.json({
            records: results.records,
            groupedByPrize: grouped,
            nonWinners,
            stats: {
                total: participants.length,
                won: wonIds.size,
                notWon: nonWinners.length
            }
        });

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// API: 获取/设置年份
// GET /api/year  -> 返回 { year: "2026" }
// POST /api/year -> 设置年份 { year: "2026" }
// ============================================================
app.get('/api/year', (req, res) => {
    try {
        const config = readJSON(CONFIG_FILE);
        res.json({ year: config.year || '' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/year', (req, res) => {
    try {
        const config = readJSON(CONFIG_FILE);
        config.year = req.body.year || '';
        writeJSON(CONFIG_FILE, config);
        res.json({ success: true, year: config.year });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// API: 管理员登录
// POST /api/login
// 验证管理密码
// ============================================================
app.post('/api/login', (req, res) => {
    const { password } = req.body;
    const config = readJSON(CONFIG_FILE);
    if (password === config.adminPassword) {
        res.json({ success: true });
    } else {
        res.status(401).json({ success: false, error: '密码错误' });
    }
});

// ============================================================
// API: 修改密码
// POST /api/change-password
// 验证原密码后设置新密码（至少4位）
// ============================================================
app.post('/api/change-password', (req, res) => {
    const { oldPassword, newPassword } = req.body;
    const config = readJSON(CONFIG_FILE);
    if (oldPassword !== config.adminPassword) {
        return res.status(401).json({ error: '原密码错误' });
    }
    if (!newPassword || newPassword.length < 4) {
        return res.status(400).json({ error: '新密码至少4位' });
    }
    config.adminPassword = newPassword;
    writeJSON(CONFIG_FILE, config);
    res.json({ success: true });
});

// ============================================================
// API: 重置所有数据
// POST /api/reset
// 清空参与者/奖品/结果/头像/花名册，恢复到初始状态
// ============================================================
app.post('/api/reset', (req, res) => {
    try {
        writeJSON(PARTICIPANTS_FILE, []);
        writeJSON(PRIZES_FILE, []);
        writeJSON(RESULTS_FILE, { records: [] });

        // 删除所有已上传的头像
        for (const f of fs.readdirSync(AVATAR_DIR)) {
            fs.unlinkSync(path.join(AVATAR_DIR, f));
        }
        // 删除所有已上传的 Excel 花名册
        for (const f of fs.readdirSync(ROSTER_DIR)) {
            fs.unlinkSync(path.join(ROSTER_DIR, f));
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// API: 导出中奖名单 (CSV)
// GET /api/export
// 以 CSV 格式导出中奖名单，含 BOM 头（兼容 Excel）
// 字段: 奖项, 批次, 编号, 姓名
// ============================================================
app.get('/api/export', (req, res) => {
    try {
        const results = readJSON(RESULTS_FILE);
        const lines = ['奖项,批次,编号,姓名'];  // CSV 表头
        for (const r of results.records) {
            for (const w of r.winners) {
                lines.push(`${r.prizeName},${r.batch},${w.id},${w.name}`);
            }
        }
        // 统计行
        lines.push('');
        lines.push(`总共中奖人数,${results.records.reduce((s, r) => s + r.winners.length, 0)}`);

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename=中奖名单.csv');
        res.send('﻿' + lines.join('\n')); // 加 BOM 让 Excel 正确识别 UTF-8
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// 静态文件回退
// 所有未匹配的路径返回 index.html（支持前端路由）
// ============================================================
app.get('*', (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ============================================================
// 错误处理中间件
// 处理 multer 文件上传错误和其他运行时错误
// ============================================================
app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: '文件大小超过限制' });
        return res.status(400).json({ error: err.message });
    }
    if (err) {
        console.error('Error:', err);
        return res.status(500).json({ error: err.message });
    }
    next();
});

// ============================================================
// 启动服务
// ============================================================
app.listen(PORT, () => {
    console.log('╔══════════════════════════════════════════╗');
    console.log('║       🎊  幸运抽奖系统  v1.0            ║');
    console.log('╠══════════════════════════════════════════╣');
    console.log(`║  地址: http://localhost:${PORT}              ║`);
    console.log(`║  密码: admin123                          ║`);
    console.log(`║  人员: ${readJSON(PARTICIPANTS_FILE).length || 0} 人                          ║`);
    console.log('╚══════════════════════════════════════════╝');

    // 启动后自动打开浏览器
    setTimeout(() => {
        const { exec } = require('child_process');
        const cmd = process.platform === 'darwin' ? 'open'
            : process.platform === 'win32' ? 'start'
                : 'xdg-open';
        exec(`${cmd} http://localhost:${PORT}`);
    }, 500);
});
