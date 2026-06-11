/**
 * ============================================================
 *  🎊 幸运抽奖系统 - 前端逻辑
 *  技术: 原生 JavaScript (无框架依赖)
 *  负责: Tab 切换 / API 调用 / 抽奖动画 / 结果展示
 * ============================================================ */

// ============================================================
// 全局状态变量
// ============================================================
let isLoggedIn = false;           // 管理员是否已登录
let currentAnimationTimer = null; // 动画定时器（用于清理）
const API = '/api';               // 后端 API 前缀
let drawSubtab = 'draw-main';     // 抽奖页子 Tab: draw-main / draw-list
let browserParticipants = [];     // 参与者浏览 - 当前数据
let browserPage = 1;              // 参与者浏览 - 当前页码
const BROWSER_PAGE_SIZE = 4;      // 参与者浏览 - 每页人数
let browserAutoTimer = null;      // 名单自动轮播定时器

// ============================================================
// Tab 切换功能
// 切换三个主页面：系统设置 / 开始抽奖 / 中奖名单
// 切换到相应页面时自动刷新数据
// ============================================================
function switchTab(tab) {
    // 隐藏所有 Tab 内容
    document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));
    // 显示目标 Tab
    document.getElementById('tab-' + tab).classList.add('active');
    document.querySelector(`.nav-btn[data-tab="${tab}"]`).classList.add('active');
    // 切换时刷新对应页面数据
    if (tab === 'draw') {
        // 离开其他页面时停止自动轮播
        stopBrowserAutoPlay();
        refreshDrawPage();
    }
    if (tab === 'results') {
        stopBrowserAutoPlay();
        refreshResultsPage();
    }
    if (tab === 'setup') {
        stopBrowserAutoPlay();
    }
}

// ============================================================
// Toast 消息通知
// 右上角弹出提示，3 秒后自动消失
// type 参数: 'success'(绿色) / 'error'(红色) / 'info'(蓝色)
// ============================================================
function toast(msg, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3000);
}

// ============================================================
// 彩色礼花效果（Canvas 实现）
// 中奖时触发的庆祝动画，200 个彩色粒子飘落
// ============================================================
function launchConfetti(duration = 3000) {
    // 创建全屏 Canvas
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;pointer-events:none;z-index:9999';
    document.body.appendChild(canvas);
    const W = canvas.width = window.innerWidth;
    const H = canvas.height = window.innerHeight;
    const ctx = canvas.getContext('2d');

    // 礼花颜色
    const colors = ['#ff0000', '#ffd700', '#ff6b6b', '#ffa500', '#ff69b4', '#00ff00', '#00bfff', '#ff4500'];

    // 生成 200 个粒子对象
    const particles = Array.from({ length: 200 }, () => ({
        x: Math.random() * W, y: -20 - Math.random() * H,
        w: Math.random() * 10 + 5, h: Math.random() * 6 + 3,
        color: colors[Math.floor(Math.random() * colors.length)],
        speed: Math.random() * 3 + 2,
        rot: Math.random() * 360, rotSpeed: Math.random() * 10 - 5
    }));

    // 逐帧绘制粒子，持续 duration 毫秒后移除 Canvas
    const start = Date.now();
    function frame() {
        if (Date.now() - start > duration) { canvas.remove(); return; }
        ctx.clearRect(0, 0, W, H);
        particles.forEach(p => {
            p.y += p.speed;
            p.rot += p.rotSpeed;
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot * Math.PI / 180);
            ctx.fillStyle = p.color;
            ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
            ctx.restore();
        });
        requestAnimationFrame(frame);
    }
    frame();
}

// ============================================================
// 头像图片渲染辅助函数
// 统一的 img 标签生成，加载失败自动回退到默认头像
// ============================================================
function avatarImg(url, alt, className = '') {
    return `<img src="${url}" alt="${alt}" class="${className}" onerror="this.onerror=null;this.src='/img/default.png'">`;
}

// ============================================================
//  系统设置页 - 功能函数
// ============================================================

/**
 * 管理员登录
 * 向后端发送密码验证请求，验证成功显示设置面板
 */
function adminLogin() {
    const pwd = document.getElementById('loginPassword').value;
    if (!pwd) { toast('请输入密码', 'error'); return; }
    fetch(API + '/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pwd })
    })
    .then(r => r.json())
    .then(d => {
        if (d.success) {
            isLoggedIn = true;
            document.getElementById('setupLogin').style.display = 'none';
            document.getElementById('setupPanel').style.display = 'block';
            toast('验证成功', 'success');
            refreshSetup(); // 加载已有数据
        } else {
            toast('密码错误', 'error');
        }
    })
    .catch(() => toast('网络错误', 'error'));
}

/**
 * 刷新设置页数据（参与者、奖品）
 */
function refreshSetup() {
    fetchParticipants();
    fetchPrizes();
}

/**
 * 上传 Excel 人员名单
 * 读取文件并通过 FormData 发送到后端
 */
function uploadRoster(input) {
    const file = input.files[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    toast('上传中...', 'info');
    fetch(API + '/upload-roster', { method: 'POST', body: form })
        .then(r => r.json())
        .then(d => {
            if (d.error) { toast(d.error, 'error'); return; }
            toast(`上传成功！共 ${d.count} 人`, 'success');
            renderRosterPreview(d);
            fetchParticipants();
        })
        .catch(e => toast('上传失败: ' + e.message, 'error'));
    input.value = '';
}

/**
 * 显示上传名单的预览信息
 * 显示总人数、有头像人数、人员列表
 */
function renderRosterPreview(data) {
    const el = document.getElementById('rosterPreview');
    if (!data.count) { el.innerHTML = ''; return; }
    const realAvatar = data.participants.filter(p => p.hasAvatar).length;
    el.innerHTML = `
        <div style="margin-top:12px;padding:12px;background:rgba(76,175,80,0.1);border-radius:8px">
            ✅ 已上传 <strong>${data.count}</strong> 人
            &nbsp;|&nbsp; 有头像: ${realAvatar} 人
            &nbsp;|&nbsp; 使用默认头像: ${data.count - realAvatar} 人
            <div style="margin-top:8px;max-height:200px;overflow-y:auto;display:flex;flex-wrap:wrap;gap:4px;font-size:.85rem;color:var(--text-dim)">
                ${data.participants.map(p =>
                    `<span style="padding:2px 8px;background:rgba(255,255,255,0.05);border-radius:4px">${p.name}${p.hasAvatar?'🖼️':'🔵'}</span>`
                ).join('')}
            </div>
        </div>
    `;
}

/**
 * 上传头像图片（批量）
 * 支持多选文件，文件名需与参与者姓名一致（不区分大小写）
 */
function uploadAvatars(input) {
    const files = input.files;
    if (!files.length) return;
    const form = new FormData();
    for (const f of files) form.append('avatars', f);
    toast(`上传 ${files.length} 张图片...`, 'info');
    fetch(API + '/upload-avatars', { method: 'POST', body: form })
        .then(r => r.json())
        .then(d => {
            if (d.error) { toast(d.error, 'error'); return; }
            toast(`上传 ${d.uploaded} 张，成功匹配 ${d.matched} 人`, 'success');
            fetchParticipants();
        })
        .catch(e => toast('上传失败: ' + e.message, 'error'));
    input.value = '';
}

/**
 * 获取参与者列表
 */
function fetchParticipants() {
    fetch(API + '/participants')
        .then(r => r.json())
        .then(d => renderNoAvatarList(d.participants))
        .catch(() => {});
}

/**
 * 显示没有真实头像的人员名单
 * 有头像的人用 🖼️ 标记，无头像的人用 🔵 标记（使用默认图片）
 */
function renderNoAvatarList(participants) {
    const noAvatar = participants.filter(p => !p.hasAvatar);
    const el = document.getElementById('noAvatarList');
    if (!noAvatar.length) {
        el.innerHTML = '<p style="color:#4caf50;margin-top:8px">✅ 所有人都有真实头像了！</p>';
        return;
    }
    if (noAvatar.length === participants.length) {
        el.innerHTML = '';
        return;
    }
    el.innerHTML = `
        <p style="color:var(--text-dim);margin-top:8px">
            还有 <strong style="color:#ff9800">${noAvatar.length}</strong> 人没有真实头像（将使用默认图片）：
            <span style="font-size:.85rem">${noAvatar.map(p => p.name).join('、')}</span>
        </p>
    `;
}

// ============================================================
//  奖品配置
// ============================================================
let prizeCount = 0;  // 用于生成唯一的行 ID

/**
 * 添加一个奖项配置行
 * 每行包含：等级 / 名称 / 中奖人数 / 批次数
 */
function addPrizeRow(data) {
    prizeCount++;
    const row = document.createElement('div');
    row.className = 'prize-row';
    row.id = 'prize-row-' + prizeCount;
    row.innerHTML = `
        <input type="number" class="prize-level" value="${data?.level || prizeCount}" min="1" placeholder="等级">
        <input type="text" class="prize-name" value="${data?.name || ''}" placeholder="如: 特等奖">
        <input type="number" class="prize-count" value="${data?.count || ''}" min="1" placeholder="人数">
        <input type="number" class="prize-batches" value="${data?.batches || 1}" min="1" placeholder="批次">
        <button class="remove-btn" onclick="this.closest('.prize-row').remove();calcPrizeSummary()">×</button>
    `;
    document.getElementById('prizeConfig').appendChild(row);
    calcPrizeSummary();
}

/**
 * 实时计算并显示奖项汇总信息
 * 展示每个奖项的分配情况（人数/批次/每批人数）
 */
function calcPrizeSummary() {
    const rows = document.querySelectorAll('#prizeConfig .prize-row:not(.header-row)');
    let total = 0;
    let html = '';
    rows.forEach(r => {
        const count = parseInt(r.querySelector('.prize-count')?.value || 0);
        const batches = parseInt(r.querySelector('.prize-batches')?.value || 1);
        const name = r.querySelector('.prize-name')?.value || '?';
        total += count;
        if (count && batches) {
            html += `${name}: ${count}人 / ${batches}批 (每批 ${Math.ceil(count/batches)}人) &nbsp;`;
        }
    });
    document.getElementById('prizeSummary').innerHTML = html
        ? `<strong>合计中奖: ${total}人</strong> &nbsp;|&nbsp; ${html}`
        : '请添加奖项';
    document.getElementById('savePrizesBtn').style.display = rows.length ? 'block' : 'none';
}

/**
 * 保存奖品配置到后端
 * 校验每个奖项数据完整后提交
 */
function savePrizes() {
    const rows = document.querySelectorAll('#prizeConfig .prize-row:not(.header-row)');
    const prizes = [];
    for (const r of rows) {
        const level = parseInt(r.querySelector('.prize-level').value);
        const name = r.querySelector('.prize-name').value.trim();
        const count = parseInt(r.querySelector('.prize-count').value);
        const batches = parseInt(r.querySelector('.prize-batches').value);
        if (!name || !count || !batches) { toast('请完整填写每个奖项', 'error'); return; }
        prizes.push({ level, name, count, batches });
    }
    if (!prizes.length) { toast('请添加至少一个奖项', 'error'); return; }
    fetch(API + '/prizes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prizes })
    })
    .then(r => r.json())
    .then(d => {
        if (d.error) { toast(d.error, 'error'); return; }
        toast('奖品配置保存成功！', 'success');
    })
    .catch(e => toast('保存失败: ' + e.message, 'error'));
}

/**
 * 从后端加载已有奖品配置并回填到表单
 */
function fetchPrizes() {
    fetch(API + '/prizes')
        .then(r => r.json())
        .then(d => {
            if (d.prizes && d.prizes.length) {
                document.querySelectorAll('#prizeConfig .prize-row:not(.header-row)').forEach(el => el.remove());
                d.prizes.forEach(p => addPrizeRow(p));
                calcPrizeSummary();
            }
        })
        .catch(() => {});
}

/**
 * 重置所有数据（清空参与者、奖品、结果、头像）
 */
function resetAll() {
    if (!confirm('⚠️ 确定要重置所有数据吗？\n参与者、奖品配置、中奖记录将全部清空！')) return;
    fetch(API + '/reset', { method: 'POST' })
        .then(r => r.json())
        .then(d => {
            if (d.success) {
                toast('已重置所有数据', 'info');
                document.querySelectorAll('#prizeConfig .prize-row:not(.header-row)').forEach(el => el.remove());
                document.getElementById('rosterPreview').innerHTML = '';
                document.getElementById('noAvatarList').innerHTML = '';
                document.getElementById('prizeSummary').innerHTML = '请添加奖项';
                document.getElementById('savePrizesBtn').style.display = 'none';
                prizeCount = 0;
            }
        })
        .catch(e => toast('重置失败: ' + e.message, 'error'));
}

/**
 * 展开/收起修改密码表单
 */
function showChangePassword() {
    const el = document.getElementById('changePasswordForm');
    el.style.display = el.style.display === 'none' ? 'block' : 'none';
}

/**
 * 修改管理员密码
 * 需要验证原密码，新密码至少 4 位
 */
function changePassword() {
    const oldPwd = document.getElementById('oldPwd').value;
    const newPwd = document.getElementById('newPwd').value;
    if (!oldPwd || !newPwd) { toast('请填写完整', 'error'); return; }
    if (newPwd.length < 4) { toast('新密码至少4位', 'error'); return; }
    fetch(API + '/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPassword: oldPwd, newPassword: newPwd })
    })
    .then(r => r.json())
    .then(d => {
        if (d.error) { toast(d.error, 'error'); return; }
        toast('密码修改成功！', 'success');
        document.getElementById('changePasswordForm').style.display = 'none';
        document.getElementById('oldPwd').value = '';
        document.getElementById('newPwd').value = '';
    })
    .catch(e => toast('修改失败: ' + e.message, 'error'));
}

// ============================================================
//  抽奖页
// ============================================================

/**
 * 刷新抽奖页面数据
 * 更新顶部统计数字，根据当前子 Tab 加载对应内容
 */
function refreshDrawPage() {
    // 总是加载统计数据
    fetch(API + '/prizes')
        .then(r => r.json())
        .then(prizeData => {
            document.getElementById('statTotal').textContent = prizeData.stats.total;
            document.getElementById('statWon').textContent = prizeData.stats.won;
            document.getElementById('statRemaining').textContent = prizeData.stats.remaining;

            // 根据当前子 Tab 加载对应内容
            if (drawSubtab === 'draw-main') {
                renderPrizeCards(prizeData);
            } else {
                loadParticipantBrowser();
            }
        })
        .catch(() => {});
}

/**
 * 切换抽奖页的子 Tab
 * @param {string} subtab - 'draw-main'(抽奖) 或 'draw-list'(名单浏览)
 */
function switchDrawSubtab(subtab) {
    drawSubtab = subtab;
    // 切换按钮状态
    document.querySelectorAll('.subnav-btn').forEach(b => b.classList.remove('active'));
    document.querySelector(`.subnav-btn[data-subtab="${subtab}"]`).classList.add('active');
    // 切换内容区
    document.querySelectorAll('.draw-subtab').forEach(el => el.classList.remove('active'));
    document.getElementById('sub-' + subtab).classList.add('active');

    // 停止自动轮播
    stopBrowserAutoPlay();

    // 加载对应数据
    if (subtab === 'draw-main') {
        loadPrizeCards();
    } else {
        loadParticipantBrowser();
    }
}

/**
 * 开始名单自动轮播
 * 每 2 秒自动翻到下一页，到最后页则回到第 1 页
 */
function startBrowserAutoPlay() {
    stopBrowserAutoPlay();
    browserAutoTimer = setInterval(() => {
        const total = browserParticipants.length;
        const totalPages = Math.max(1, Math.ceil(total / BROWSER_PAGE_SIZE));
        if (totalPages <= 1) return;
        // 循环：到最后一页后回到第一页
        if (browserPage >= totalPages) {
            browserPage = 1;
        } else {
            browserPage++;
        }
        renderBrowserPage();
    }, 2000);
}

/**
 * 停止名单自动轮播
 */
function stopBrowserAutoPlay() {
    if (browserAutoTimer) {
        clearInterval(browserAutoTimer);
        browserAutoTimer = null;
    }
    // 重置按钮状态
    const btn = document.getElementById('btnAutoPlay');
    if (btn) {
        btn.textContent = '▶ 自动循环抽奖名单';
        btn.classList.remove('playing');
    }
}

/**
 * 切换自动循环播放
 * 点一下开始，再点一下停止
 */
function toggleBrowserAutoPlay() {
    const btn = document.getElementById('btnAutoPlay');
    if (browserAutoTimer) {
        // 正在播放 → 停止
        stopBrowserAutoPlay();
    } else {
        // 停止中 → 开始
        const total = browserParticipants.length;
        const totalPages = Math.max(1, Math.ceil(total / BROWSER_PAGE_SIZE));
        if (totalPages <= 1) {
            toast('人数太少，无需循环', 'info');
            return;
        }
        startBrowserAutoPlay();
        btn.textContent = '⏸ 停止循环';
        btn.classList.add('playing');
    }
}

/**
 * 加载奖项卡片数据
 */
function loadPrizeCards() {
    fetch(API + '/prizes')
        .then(r => r.json())
        .then(d => renderPrizeCards(d))
        .catch(() => {});
}

/**
 * 加载参与者浏览数据
 */
function loadParticipantBrowser() {
    fetch(API + '/participants')
        .then(r => r.json())
        .then(d => renderParticipantBrowser(d.participants))
        .catch(() => {});
}

/**
 * 渲染奖项卡片列表
 * 每个奖项显示图标、名称、进度和抽取按钮
 * 已抽完的卡片变灰并禁用按钮
 */
function renderPrizeCards(data) {
    const container = document.getElementById('prizeCards');
    if (!data.prizes || !data.prizes.length) {
        container.innerHTML = `<div class="empty-state"><p>🎯 请先在"系统设置"中上传名单并配置奖品</p></div>`;
        return;
    }
    const icons = ['🥇', '🥈', '🥉', '🎁', '🎀', '🧧', '🎊', '🎉'];
    const cards = data.prizes.map(p => {
        const progress = p.count > 0 ? (p.drawnCount / p.count * 100) : 0;
        const isDone = p.drawnCount >= p.count;
        const remaining = p.count - p.drawnCount;
        const icon = icons[(p.level - 1) % icons.length];
        return `
            <div class="prize-card ${isDone ? 'completed' : ''}">
                <div class="prize-icon">${icon}</div>
                <div class="prize-name">${p.name}</div>
                <div class="prize-level">${isDone ? '✅ 已抽完' : `剩余 ${remaining} 人`}</div>
                <div class="prize-progress">
                    <div class="progress-text">已抽 ${p.drawnCount}/${p.count} 人  ·  共 ${p.batches} 批</div>
                    <div class="progress-bar"><div class="fill" style="width:${progress}%"></div></div>
                </div>
                <button class="btn-draw ${isDone ? 'done' : ''}" ${isDone ? 'disabled' : ''}
                        onclick="startDraw(${p.level}, '${p.name}')">
                    ${isDone ? '✅ 已抽完' : '🎰 抽取'}
                </button>
            </div>
        `;
    }).join('');
    container.innerHTML = cards;
}

// ============================================================
//  参与者浏览（分页展示） + 随机重排
// ============================================================

/**
 * 渲染参与者分页浏览
 * 每页显示 4 人（2×2 网格），带头像、编号、姓名
 * 支持翻页和随机重排
 */
function renderParticipantBrowser(participants) {
    browserParticipants = participants || [];
    browserPage = 1;
    const total = browserParticipants.length;

    document.getElementById('browserTotal').textContent = total + ' 人';
    renderBrowserPage();
}

/**
 * 渲染当前页的参与者（2×2 网格）
 */
function renderBrowserPage() {
    const grid = document.getElementById('browserGrid');
    const total = browserParticipants.length;
    const totalPages = Math.max(1, Math.ceil(total / BROWSER_PAGE_SIZE));
    const page = Math.min(browserPage, totalPages);

    const start = (page - 1) * BROWSER_PAGE_SIZE;
    const end = Math.min(start + BROWSER_PAGE_SIZE, total);
    const pageData = browserParticipants.slice(start, end);

    if (!pageData.length) {
        grid.innerHTML = '<div class="browser-empty">暂无参与者</div>';
        return;
    }

    grid.innerHTML = pageData.map(p => `
        <div class="browser-person">
            <div class="browser-avatar">
                ${avatarImg(p.avatarUrl, p.name)}
            </div>
            <div class="browser-info">
                <div class="browser-name">${p.name}</div>
            </div>
        </div>
    `).join('') +
    // 补足空白占位格，保证每页固定 4 个格子，翻页按钮位置不变
    Array.from({ length: BROWSER_PAGE_SIZE - pageData.length }, () => `
        <div class="browser-person-placeholder"></div>
    `).join('');

    // 更新翻页按钮状态
    document.getElementById('pageInfo').textContent = `${page}/${totalPages}`;
    document.getElementById('prevPage').disabled = page <= 1;
    document.getElementById('nextPage').disabled = page >= totalPages;
    browserPage = page;
}

/**
 * 翻页
 * @param {number} delta - 翻页方向（-1 上一页，+1 下一页）
 */
function changePage(delta) {
    browserPage += delta;
    renderBrowserPage();
    // 手动翻页后重启自动轮播计时（不改变按钮状态）
    if (browserAutoTimer) {
        clearInterval(browserAutoTimer);
        browserAutoTimer = setInterval(() => {
            const total = browserParticipants.length;
            const totalPages = Math.max(1, Math.ceil(total / BROWSER_PAGE_SIZE));
            if (totalPages <= 1) return;
            if (browserPage >= totalPages) { browserPage = 1; } else { browserPage++; }
            renderBrowserPage();
        }, 2000);
    }
}

/**
 * 随机重排参与者名单
 * 调后端 API 打乱顺序后刷新列表
 */
function shuffleParticipants() {
    const btn = document.querySelector('.btn-shuffle');
    btn.disabled = true;
    btn.textContent = '⏳ 重排中...';

    fetch(API + '/shuffle', { method: 'POST' })
        .then(r => r.json())
        .then(d => {
            if (d.error) { toast(d.error, 'error'); return; }
            toast('✅ 名单已随机重排！', 'success');
            // 刷新统计和列表
            loadParticipantBrowser();
            fetch(API + '/prizes')
                .then(r => r.json())
                .then(pd => {
                    document.getElementById('statTotal').textContent = pd.stats.total;
                });
        })
        .catch(e => toast('重排失败: ' + e.message, 'error'))
        .finally(() => {
            btn.disabled = false;
            btn.textContent = '🔀 随机重排';
        });
}

// ============================================================
//  抽奖动画流程
//  分为三个阶段：
//   Phase 1 - 名字滚动动画（Slot Machine 效果）
//   Phase 2 - 逐一定格揭晓
//   Phase 3 - 展示最终结果 + 礼花
// ============================================================

/**
 * 发起抽奖请求并播放动画
 * @param {number} level - 奖项等级
 * @param {string} prizeName - 奖项名称
 */
function startDraw(level, prizeName) {
    if (currentAnimationTimer) { clearTimeout(currentAnimationTimer); currentAnimationTimer = null; }

    const modal = document.getElementById('drawModal');
    const container = document.getElementById('drawAnimationContainer');

    // 第0步: 向后端请求抽奖
    fetch(API + '/draw/' + level, { method: 'POST' })
        .then(r => r.json())
        .then(data => {
            if (data.error) { toast(data.error, 'error'); return; }

            const winners = data.winners;
            const count = winners.length;
            modal.style.display = 'flex';

            // 第1步: 渲染滚动动画界面（名字显示 "???"）
            container.innerHTML = `
                <div class="drawing-phase">
                    <h2>🎰 ${prizeName} 抽奖中...</h2>
                    <div class="slot-grid">
                        ${Array(count).fill(`
                            <div class="slot-card spinning">
                                <div class="slot-avatar">👤</div>
                                <div class="slot-name spinning-text">???</div>
                                <div class="slot-sub" style="color:var(--text-dim);font-size:.85rem;margin-top:4px">——</div>
                            </div>
                        `).join('')}
                    </div>
                    <p style="color:var(--text-dim);margin-top:12px">🎯 正在抽取幸运儿...</p>
                </div>
            `;

            // 第2步: 获取参与者名单用于滚动
            fetch(API + '/participants')
                .then(r => r.json())
                .then(partData => {
                    const allPeople = partData.participants.map(p => ({
                        name: p.name,
                        avatarUrl: p.avatarUrl
                    }));

                    // 第3步: 开始滚动动画（间隔 100ms）
                    let frame = 0;
                    const totalFrames = 35;  // 总共滚动 35 帧
                    const cards = container.querySelectorAll('.slot-card');

                    const anim = setInterval(() => {
                        frame++;
                        cards.forEach((card, i) => {
                            const nameEl = card.querySelector('.slot-name');
                            const avatarEl = card.querySelector('.slot-avatar');
                            const subEl = card.querySelector('.slot-sub');
                            // 每个卡片在不同帧停止（从右到左依次揭晓）
                            const stopFrame = totalFrames - (count - i) * 3;

                            if (frame < stopFrame) {
                                // 滚动中: 随机显示名字
                                const rand = allPeople[Math.floor(Math.random() * allPeople.length)];
                                nameEl.textContent = rand.name;
                                nameEl.className = 'slot-name spinning-text';
                                avatarEl.innerHTML = avatarImg(rand.avatarUrl, rand.name, 'inline-avatar');
                                subEl.textContent = '...';
                            } else if (frame === stopFrame) {
                                // 揭晓: 显示实际中奖人
                                const w = winners[i];
                                nameEl.textContent = w.name;
                                nameEl.className = 'slot-name';
                                card.className = 'slot-card winner-card';
                                avatarEl.innerHTML = avatarImg(w.avatarUrl, w.name, 'inline-avatar');
                                subEl.textContent = '🎉 中奖！';
                            }
                        });
                        // 所有卡片揭晓后进入结果页
                        if (frame >= totalFrames + 3) {
                            clearInterval(anim);
                            setTimeout(() => showDrawResult(winners, prizeName), 400);
                        }
                    }, 100);
                });
        })
        .catch(e => toast('抽奖失败: ' + e.message, 'error'));
}

/**
 * 展示抽奖结果（最终页面）
 * 显示每位中奖者的头像、编号、姓名
 * 触发彩色礼花效果
 */
function showDrawResult(winners, prizeName) {
    const container = document.getElementById('drawAnimationContainer');
    container.innerHTML = `
        <div class="result-state">
            <div class="congrats-title">🎉 恭喜中奖 🎉</div>
            <div class="congrats-subtitle">获得 ${prizeName}</div>
            <div class="winners-grid">
                ${winners.map(w => `
                    <div class="winner-card-result">
                        <div class="winner-avatar">
                            ${avatarImg(w.avatarUrl, w.name)}
                        </div>
                        <div class="winner-name-result">${w.name}</div>
                    </div>
                `).join('')}
            </div>
            <button class="confirm-btn" onclick="closeDrawModal()">🎊 确认</button>
        </div>
    `;
    // 放礼花庆祝
    launchConfetti(4000);
}

/**
 * 关闭抽奖弹窗并刷新页面数据
 */
function closeDrawModal() {
    document.getElementById('drawModal').style.display = 'none';
    refreshDrawPage();
}

// ============================================================
//  结果页
// ============================================================

/**
 * 刷新结果页面
 * 显示统计数据和所有中奖记录
 */
function refreshResultsPage() {
    fetch(API + '/results')
        .then(r => r.json())
        .then(d => {
            document.getElementById('resTotal').textContent = d.stats.total;
            document.getElementById('resWon').textContent = d.stats.won;
            document.getElementById('resNotWon').textContent = d.stats.notWon;
            renderResults(d);
        })
        .catch(() => {});
}

/**
 * 渲染中奖结果
 * 按奖项分组显示中奖人信息（头像缩略图 + 编号 + 姓名）
 * 末尾显示未中奖人员列表
 */
function renderResults(data) {
    const container = document.getElementById('resultsContent');
    if (!data.records.length) {
        container.innerHTML = '<div class="empty-state"><p>🏆 还没有中奖记录</p></div>';
        return;
    }
    const icons = ['🥇', '🥈', '🥉', '🎁', '🎀', '🧧', '🎊', '🎉'];
    let html = '';

    // 按奖项分组显示
    for (const [prizeName, records] of Object.entries(data.groupedByPrize)) {
        const level = records[0]?.level || 0;
        const icon = icons[(level - 1) % icons.length];
        const allWinners = records.flatMap(r => r.winners);
        html += `
            <div class="results-group">
                <h3>${icon} ${prizeName}（共 ${allWinners.length} 人）</h3>
                <div class="results-winners">
                    ${allWinners.map(w => `
                        <div class="result-person">
                            <div class="mini-avatar">
                                ${avatarImg(w.avatarUrl, w.name)}
                            </div>
                            <div>
                                <div class="person-name">${w.name}</div>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

    // 未中奖人员
    if (data.nonWinners && data.nonWinners.length) {
        html += `
            <div class="results-group non-winners-section">
                <h3>😅 未中奖（${data.nonWinners.length} 人）</h3>
                <div class="non-winners-grid">
                    ${data.nonWinners.map(p => `
                        <span class="non-winner-item">${p.name}</span>
                    `).join('')}
                </div>
            </div>
        `;
    }
    container.innerHTML = html;
}

/**
 * 导出中奖名单 CSV 文件
 * 在新窗口打开下载链接
 */
function exportCSV() {
    window.open(API + '/export', '_blank');
    toast('正在下载中奖名单...', 'info');
}

// ============================================================
//  页面初始化
//  页面加载完成后自动刷新抽奖页数据
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    // 加载年份
    fetch(API + '/year')
        .then(r => r.json())
        .then(d => {
            if (d.year) document.getElementById('yearInput').value = d.year;
        })
        .catch(() => {});

    // 年份输入框 - 失焦或按 Enter 时保存
    document.getElementById('yearInput').addEventListener('change', function() {
        const val = this.value.trim();
        fetch(API + '/year', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ year: val })
        }).catch(() => {});
    });
    document.getElementById('yearInput').addEventListener('keydown', function(e) {
        if (e.key === 'Enter') this.blur();
    });

    refreshDrawPage();
});
