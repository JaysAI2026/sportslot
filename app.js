// ========== 体育彩票开奖统计程序 - 主逻辑 ==========

const App = {
    // 数据
    data: LOTTERY_DATA,
    filteredData: [],
    currentPage: 1,
    pageSize: 15,
    STORAGE_KEY: 'lottery_data_v2',
    lastSyncTime: null,

    // 初始化（异步加载数据）
    async init() {
        // 先从 localStorage 加载缓存数据
        const cached = this.loadFromStorage();
        if (cached && cached.length > 0) {
            this.data = cached;
            this.lastSyncTime = localStorage.getItem('lottery_last_sync');
        }

        this.filteredData = [...this.data];
        this.renderAll();
        this.bindEvents();
        this.updateSyncUI();

        // 页面加载后自动尝试拉取最新数据
        const lastSync = localStorage.getItem('lottery_last_sync_date');
        const today = new Date().toISOString().slice(0, 10);
        if (lastSync !== today) {
            // 每天首次访问时自动刷新
            await this.refreshData(true);
        }
    },

    // 从 localStorage 加载数据
    loadFromStorage() {
        try {
            const raw = localStorage.getItem(this.STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) {
                    return parsed;
                }
            }
        } catch (e) {
            console.warn('localStorage 数据解析失败，使用默认数据');
        }
        return null;
    },

    // 保存数据到 localStorage
    saveToStorage() {
        try {
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify(this.data));
            const now = new Date().toISOString();
            localStorage.setItem('lottery_last_sync', now);
            localStorage.setItem('lottery_last_sync_date', now.slice(0, 10));
            this.lastSyncTime = now;
        } catch (e) {
            console.warn('localStorage 存储空间不足');
        }
    },

    // 更新同步状态 UI
    updateSyncUI() {
        const el = document.getElementById('syncStatus');
        if (el) {
            if (this.lastSyncTime) {
                const dt = new Date(this.lastSyncTime);
                const timeStr = dt.toLocaleString('zh-CN', {
                    month: '2-digit', day: '2-digit',
                    hour: '2-digit', minute: '2-digit'
                });
                el.innerHTML = `<span class="sync-ok">数据更新于 ${timeStr}</span>`;
            } else {
                el.innerHTML = '<span class="sync-default">使用默认数据（40期）</span>';
            }
        }
    },

    // 刷新数据（从API拉取最新）
    async refreshData(silent = false) {
        const btn = document.getElementById('btnRefresh');
        const status = document.getElementById('syncStatus');

        if (!silent) {
            if (btn) btn.disabled = true;
            if (status) status.innerHTML = '<span class="sync-loading">⏳ 正在拉取最新数据...</span>';
        }

        let newItems = null;
        const endpoints = [
            // 官方体彩API - 大乐透
            'https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry?gameNo=85&provinceId=0&pageSize=20&isVerify=1&pageNo=1',
            // 备用: 500.com API
            'https://api.500.com/lottery/index.php?c=history&a=historyList&f_lt=85&f_ps=20&f_pe=1',
        ];

        for (const url of endpoints) {
            try {
                newItems = await this.tryFetchAPI(url);
                if (newItems && newItems.length > 0) break;
            } catch (e) {
                console.warn('API尝试失败:', url, e.message);
            }
        }

        if (newItems && newItems.length > 0) {
            const merged = this.mergeNewData(newItems);
            if (merged > 0) {
                this.saveToStorage();
                this.filteredData = [...this.data];
                this.renderAll();
                if (!silent) this.showToast(`✅ 已更新 ${merged} 期新数据`);
            } else {
                if (!silent) this.showToast('数据已是最新');
            }
            this.updateSyncUI();
        } else {
            if (!silent && status) {
                status.innerHTML = '<span class="sync-default">无法连接服务器，使用本地缓存数据</span>';
            }
            // 尝试通过CORS代理获取
            const proxyResult = await this.tryProxyFetch();
            if (proxyResult && proxyResult.length > 0) {
                const merged = this.mergeNewData(proxyResult);
                if (merged > 0) {
                    this.saveToStorage();
                    this.filteredData = [...this.data];
                    this.renderAll();
                    if (!silent) this.showToast(`✅ 已更新 ${merged} 期新数据`);
                }
            }
            this.updateSyncUI();
        }

        if (btn) btn.disabled = false;
    },

    // 尝试从API获取数据
    async tryFetchAPI(url) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
            const resp = await fetch(url, {
                signal: controller.signal,
                headers: { 'Accept': 'application/json' }
            });
            clearTimeout(timeout);

            if (!resp.ok) return null;

            const json = await resp.json();
            return this.parseSportteryData(json);
        } catch (e) {
            clearTimeout(timeout);
            return null;
        }
    },

    // 通过CORS代理获取
    async tryProxyFetch() {
        const proxyUrls = [
            'https://api.allorigins.win/raw?url=',
            'https://corsproxy.io/?url=',
        ];

        const targetUrl = 'https://webapi.sporttery.cn/gateway/lottery/getHistoryPageListV1.qry?gameNo=85&provinceId=0&pageSize=20&isVerify=1&pageNo=1';

        for (const proxy of proxyUrls) {
            try {
                const resp = await fetch(proxy + encodeURIComponent(targetUrl), {
                    signal: AbortSignal.timeout(12000)
                });
                if (resp.ok) {
                    const json = await resp.json();
                    const result = this.parseSportteryData(json);
                    if (result && result.length > 0) return result;
                }
            } catch (e) {
                continue;
            }
        }
        return null;
    },

    // 解析体彩官方API数据
    parseSportteryData(json) {
        try {
            const list = json?.data?.list || json?.value?.list || json?.result || [];
            if (!list || list.length === 0) return null;

            return list.map(item => {
                const lotteryDrawNum = item.lotteryDrawNum || item.issue || item.period || '';
                const lotteryDrawResult = item.lotteryDrawResult || item.result || item.drawNumber || '';
                const prizeLevelNum = parseInt(item.prizeLevelNum || item.firstPrizeCount || 0);
                const poolBalanceAfterdraw = parseFloat(item.poolBalanceAfterdraw || item.pool || 0);
                const drawDate = (item.lotteryDrawTime || item.drawTime || '').slice(0, 10);

                // 解析号码：格式通常是 "01 02 03 04 05 06 07" (前5+后2)
                const parts = lotteryDrawResult.trim().split(/\s+/).map(n => parseInt(n));
                const front = parts.slice(0, 5);
                const back = parts.slice(5, 7);

                if (front.length !== 5 || back.length !== 2 || !lotteryDrawNum) return null;

                return {
                    period: lotteryDrawNum,
                    date: drawDate,
                    front: front,
                    back: back,
                    firstPrize: prizeLevelNum || 0,
                    pool: poolBalanceAfterdraw > 10 ? +(poolBalanceAfterdraw / 100000000).toFixed(2) : +(poolBalanceAfterdraw || 0).toFixed(2),
                };
            }).filter(Boolean);
        } catch (e) {
            console.warn('数据解析失败:', e);
            return null;
        }
    },

    // 合并新数据（去重，按期号排序）
    mergeNewData(newItems) {
        const existingPeriods = new Set(this.data.map(d => d.period));
        let added = 0;

        newItems.forEach(item => {
            if (!existingPeriods.has(item.period)) {
                this.data.unshift(item);
                existingPeriods.add(item.period);
                added++;
            }
        });

        // 按期号降序排列
        this.data.sort((a, b) => b.period.localeCompare(a.period));

        return added;
    },

    // 绑定事件
    bindEvents() {
        // 标签切换
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', () => this.switchTab(btn.dataset.tab));
        });

        // 数据刷新
        const btnRefresh = document.getElementById('btnRefresh');
        if (btnRefresh) {
            btnRefresh.addEventListener('click', () => this.refreshData());
        }

        // 搜索
        document.getElementById('btnSearch').addEventListener('click', () => this.search());
        document.getElementById('btnReset').addEventListener('click', () => this.resetSearch());
        document.getElementById('searchPeriod').addEventListener('keyup', (e) => {
            if (e.key === 'Enter') this.search();
        });

        // 走势图
        document.getElementById('trendPeriods').addEventListener('change', () => {
            this.renderTrendChart();
            this.renderOmitTable();
        });
        document.getElementById('freqPeriods').addEventListener('change', () => this.renderFreqChart());

        // 智能选号
        document.getElementById('btnSmartPick').addEventListener('click', () => this.smartPick());

        // 随机选号
        document.getElementById('btnRandom').addEventListener('click', () => this.randomPick());
        document.getElementById('incCount').addEventListener('click', () => this.changeRandomCount(1));
        document.getElementById('decCount').addEventListener('click', () => this.changeRandomCount(-1));
    },

    // 切换标签页
    switchTab(tabName) {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));

        document.querySelector(`[data-tab="${tabName}"]`).classList.add('active');
        document.getElementById(`tab-${tabName}`).classList.add('active');

        if (tabName === 'trend') {
            this.renderTrendChart();
            this.renderFreqChart();
            this.renderOmitTable();
        }
    },

    // ========== 开奖结果 ==========
    search() {
        const period = document.getElementById('searchPeriod').value.trim();
        const dateFrom = document.getElementById('dateFrom').value;
        const dateTo = document.getElementById('dateTo').value;

        this.filteredData = this.data.filter(item => {
            if (period && !item.period.includes(period)) return false;
            if (dateFrom && item.date < dateFrom) return false;
            if (dateTo && item.date > dateTo) return false;
            return true;
        });

        this.currentPage = 1;
        this.renderAll();
    },

    resetSearch() {
        document.getElementById('searchPeriod').value = '';
        document.getElementById('dateFrom').value = '';
        document.getElementById('dateTo').value = '';
        this.filteredData = [...this.data];
        this.currentPage = 1;
        this.renderAll();
    },

    // 渲染全部结果模块
    renderAll() {
        this.renderStats();
        this.renderResults();
    },

    // 统计概览
    renderStats() {
        const totalPeriods = this.filteredData.length;
        const totalFirstPrize = this.filteredData.reduce((sum, d) => sum + d.firstPrize, 0);
        const latestPool = this.filteredData.length > 0 ? this.filteredData[0].pool : 0;
        const latestDate = this.filteredData.length > 0 ? this.filteredData[0].date : '--';

        document.getElementById('statTotalPeriods').textContent = totalPeriods;
        document.getElementById('statFirstPrize').textContent = totalFirstPrize;
        document.getElementById('statPool').textContent = latestPool + '亿';
        document.getElementById('statLatest').textContent = latestDate;
    },

    // 渲染结果表格
    renderResults() {
        const start = (this.currentPage - 1) * this.pageSize;
        const end = start + this.pageSize;
        const pageData = this.filteredData.slice(start, end);
        const tbody = document.getElementById('resultTableBody');

        document.getElementById('resultCount').textContent = `共 ${this.filteredData.length} 条`;

        if (pageData.length === 0) {
            tbody.innerHTML = '<tr><td colspan="11" style="padding: 40px; color: #999;">暂无数据</td></tr>';
            document.getElementById('pagination').innerHTML = '';
            return;
        }

        tbody.innerHTML = pageData.map(d => `
            <tr>
                <td><strong>${d.period}</strong></td>
                <td>${d.date}</td>
                ${d.front.map(n => `<td><span class="ball ball-front">${String(n).padStart(2, '0')}</span></td>`).join('')}
                ${d.back.map(n => `<td><span class="ball ball-back">${String(n).padStart(2, '0')}</span></td>`).join('')}
                <td>${d.firstPrize}注</td>
                <td>${d.pool}亿</td>
            </tr>
        `).join('');

        this.renderPagination();
    },

    // 分页
    renderPagination() {
        const totalPages = Math.ceil(this.filteredData.length / this.pageSize);
        const pagination = document.getElementById('pagination');

        if (totalPages <= 1) {
            pagination.innerHTML = '';
            return;
        }

        let html = '';
        html += `<button class="page-btn" ${this.currentPage === 1 ? 'disabled' : ''} data-page="${this.currentPage - 1}">‹</button>`;

        const maxVisible = 5;
        let startPage = Math.max(1, this.currentPage - Math.floor(maxVisible / 2));
        let endPage = Math.min(totalPages, startPage + maxVisible - 1);
        if (endPage - startPage < maxVisible - 1) {
            startPage = Math.max(1, endPage - maxVisible + 1);
        }

        if (startPage > 1) {
            html += `<button class="page-btn" data-page="1">1</button>`;
            if (startPage > 2) html += `<span class="page-info">...</span>`;
        }

        for (let i = startPage; i <= endPage; i++) {
            html += `<button class="page-btn ${i === this.currentPage ? 'active' : ''}" data-page="${i}">${i}</button>`;
        }

        if (endPage < totalPages) {
            if (endPage < totalPages - 1) html += `<span class="page-info">...</span>`;
            html += `<button class="page-btn" data-page="${totalPages}">${totalPages}</button>`;
        }

        html += `<button class="page-btn" ${this.currentPage === totalPages ? 'disabled' : ''} data-page="${this.currentPage + 1}">›</button>`;

        pagination.innerHTML = html;

        pagination.querySelectorAll('.page-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const page = parseInt(btn.dataset.page);
                if (page >= 1 && page <= totalPages) {
                    this.currentPage = page;
                    this.renderResults();
                    document.querySelector('.tab-content.active').scrollIntoView({ behavior: 'smooth' });
                }
            });
        });
    },

    // ========== 走势分析 ==========
    getRecentData(count) {
        return this.data.slice(0, Math.min(count, this.data.length));
    },

    // 星期映射
    getWeekday(dateStr) {
        const d = new Date(dateStr);
        const days = ['日', '一', '二', '三', '四', '五', '六'];
        return days[d.getDay()];
    },

    // 前区号码分区: 1=一区(01-12), 2=二区(13-24), 3=三区(25-35)
    getZone(n) {
        if (n <= 12) return 1;
        if (n <= 24) return 2;
        return 3;
    },

    // 计算和值
    calcSum(front) {
        return front.reduce((a, b) => a + b, 0);
    },

    // 计算跨度
    calcSpan(front) {
        const s = [...front].sort((a, b) => a - b);
        return s[s.length - 1] - s[0];
    },

    // 计算区间比
    calcZoneRatio(front) {
        const zones = [0, 0, 0];
        front.forEach(n => { zones[this.getZone(n) - 1]++; });
        return zones.join(':');
    },

    // 计算奇偶比
    calcOddEvenRatio(front) {
        let odd = 0, even = 0;
        front.forEach(n => { n % 2 === 1 ? odd++ : even++; });
        return `${odd}:${even}`;
    },

    // 渲染综合走势图
    renderTrendChart() {
        const count = parseInt(document.getElementById('trendPeriods').value);
        const displayData = this.getRecentData(count);

        if (displayData.length === 0) {
            document.getElementById('trendChart').innerHTML =
                '<p style="text-align:center;padding:40px;color:#999;">暂无数据</p>';
            return;
        }

        // 从旧到新排列用于遗漏计算
        const allData = [...displayData].reverse();

        // 初始化遗漏计数器
        const frontOmit = {}; // num -> current omission count
        const backOmit = {};
        for (let i = 1; i <= 35; i++) frontOmit[i] = 0;
        for (let i = 1; i <= 12; i++) backOmit[i] = 0;

        // 统计用
        const frontTotal = {};  // 出现总次数
        const frontMaxOmit = {}; // 最大遗漏
        const frontMaxConsec = {}; // 最大连出
        const frontCurConsec = {}; // 当前连出
        for (let i = 1; i <= 35; i++) {
            frontTotal[i] = 0;
            frontMaxOmit[i] = 0;
            frontMaxConsec[i] = 0;
            frontCurConsec[i] = 0;
        }
        const backTotal = {};
        const backMaxOmit = {};
        const backMaxConsec = {};
        const backCurConsec = {};
        for (let i = 1; i <= 12; i++) {
            backTotal[i] = 0;
            backMaxOmit[i] = 0;
            backMaxConsec[i] = 0;
            backCurConsec[i] = 0;
        }

        // 构建每行数据
        const rows = [];

        allData.forEach((d, idx) => {
            // 前区遗漏更新
            const frontHits = {}; // 本期是否中出
            const frontOmitVals = {};
            for (let i = 1; i <= 35; i++) {
                frontOmit[i]++;
                if (d.front.includes(i)) {
                    frontHits[i] = true;
                    frontOmitVals[i] = 0;
                    frontTotal[i]++;
                    frontCurConsec[i]++;
                    if (frontCurConsec[i] > frontMaxConsec[i]) {
                        frontMaxConsec[i] = frontCurConsec[i];
                    }
                    // 更新最大遗漏（看本期前遗漏了多少期）
                    if (frontOmit[i] - 1 > frontMaxOmit[i]) {
                        frontMaxOmit[i] = frontOmit[i] - 1;
                    }
                    frontOmit[i] = 0;
                } else {
                    frontOmitVals[i] = frontOmit[i];
                    if (frontCurConsec[i] > 0) {
                        frontCurConsec[i] = 0;
                    }
                }
            }

            // 后区遗漏更新
            const backHits = {};
            const backOmitVals = {};
            for (let i = 1; i <= 12; i++) {
                backOmit[i]++;
                if (d.back.includes(i)) {
                    backHits[i] = true;
                    backOmitVals[i] = 0;
                    backTotal[i]++;
                    backCurConsec[i]++;
                    if (backCurConsec[i] > backMaxConsec[i]) {
                        backMaxConsec[i] = backCurConsec[i];
                    }
                    if (backOmit[i] - 1 > backMaxOmit[i]) {
                        backMaxOmit[i] = backOmit[i] - 1;
                    }
                    backOmit[i] = 0;
                } else {
                    backOmitVals[i] = backOmit[i];
                    if (backCurConsec[i] > 0) {
                        backCurConsec[i] = 0;
                    }
                }
            }

            rows.push({
                period: d.period,
                weekday: this.getWeekday(d.date),
                frontHits,
                backHits,
                frontOmitVals,
                backOmitVals,
                sum: this.calcSum(d.front),
                span: this.calcSpan(d.front),
                zoneRatio: this.calcZoneRatio(d.front),
                oddEven: this.calcOddEvenRatio(d.front),
            });
        });

        // 处理最后的最大遗漏（未重置的）
        for (let i = 1; i <= 35; i++) {
            if (frontOmit[i] > frontMaxOmit[i]) {
                frontMaxOmit[i] = frontOmit[i];
            }
        }
        for (let i = 1; i <= 12; i++) {
            if (backOmit[i] > backMaxOmit[i]) {
                backMaxOmit[i] = backOmit[i];
            }
        }

        // 当前遗漏（最后一行最新数据）
        const lastRow = rows[rows.length - 1];
        const currentFrontOmit = {};
        const currentBackOmit = {};
        for (let i = 1; i <= 35; i++) currentFrontOmit[i] = lastRow.frontOmitVals[i];
        for (let i = 1; i <= 12; i++) currentBackOmit[i] = lastRow.backOmitVals[i];

        // 计算平均遗漏
        const frontAvgOmit = {};
        const backAvgOmit = {};
        const totalPeriods = allData.length;
        for (let i = 1; i <= 35; i++) {
            frontAvgOmit[i] = frontTotal[i] > 0
                ? (totalPeriods / frontTotal[i]).toFixed(1)
                : totalPeriods;
        }
        for (let i = 1; i <= 12; i++) {
            backAvgOmit[i] = backTotal[i] > 0
                ? (totalPeriods / backTotal[i]).toFixed(1)
                : totalPeriods;
        }

        // ---- 渲染表格 ----
        // 反转rows使最新在上面
        const displayRows = [...rows].reverse();

        let html = '<table>';

        // === 表头 ===
        html += '<thead><tr>';
        html += '<th class="period-h" rowspan="2">期号</th>';
        // 前区按分区
        html += '<th class="zone-a-h" colspan="12">前区一区 01-12</th>';
        html += '<th class="zone-b-h" colspan="12">前区二区 13-24</th>';
        html += '<th class="zone-c-h" colspan="11">前区三区 25-35</th>';
        html += '<th class="back-h" colspan="12">后区 01-12</th>';
        html += '<th class="info-h" rowspan="2">和值</th>';
        html += '<th class="info-h" rowspan="2">跨度</th>';
        html += '<th class="info-h" rowspan="2">区间比</th>';
        html += '<th class="info-h" rowspan="2">奇偶比</th>';
        html += '</tr><tr>';
        for (let i = 1; i <= 35; i++) {
            const z = this.getZone(i);
            const zh = z === 1 ? 'zone-a-h' : z === 2 ? 'zone-b-h' : 'zone-c-h';
            html += `<th class="${zh}">${String(i).padStart(2, '0')}</th>`;
        }
        for (let i = 1; i <= 12; i++) {
            html += `<th class="back-h">${String(i).padStart(2, '0')}</th>`;
        }
        html += '</tr></thead>';

        // === 数据行 ===
        html += '<tbody>';
        displayRows.forEach((row, ri) => {
            html += '<tr>';

            // 期号
            const periodShort = row.period.slice(-3);
            const weekday = row.weekday;
            html += `<td class="td-period">${row.period}<br><span style="font-size:0.6rem;color:#888;">周${weekday}</span></td>`;

            // 前区 01-35
            for (let i = 1; i <= 35; i++) {
                const z = this.getZone(i);
                const zoneClass = z === 1 ? 'cell-zone-a' : z === 2 ? 'cell-zone-b' : 'cell-zone-c';
                if (row.frontHits[i]) {
                    html += `<td class="cell-hit-front">${String(i).padStart(2, '0')}</td>`;
                } else {
                    const ov = row.frontOmitVals[i];
                    html += `<td class="${zoneClass} cell-miss">${ov === 0 ? '' : ov}</td>`;
                }
            }

            // 后区 01-12
            for (let i = 1; i <= 12; i++) {
                if (row.backHits[i]) {
                    html += `<td class="cell-hit-back">${String(i).padStart(2, '0')}</td>`;
                } else {
                    const ov = row.backOmitVals[i];
                    html += `<td class="cell-back cell-miss">${ov === 0 ? '' : ov}</td>`;
                }
            }

            // 信息列
            html += `<td class="td-info">${row.sum}</td>`;
            html += `<td class="td-info">${row.span}</td>`;
            html += `<td class="td-info">${row.zoneRatio}</td>`;
            html += `<td class="td-info">${row.oddEven}</td>`;

            html += '</tr>';
        });
        html += '</tbody>';

        // === 统计行 ===
        html += '<tfoot>';

        // 出现总次数
        html += '<tr><td class="foot-label">出现总次数</td>';
        for (let i = 1; i <= 35; i++) {
            const v = frontTotal[i];
            html += `<td class="${v >= 5 ? 'foot-hot' : v >= 3 ? 'foot-cold' : ''}">${v}</td>`;
        }
        for (let i = 1; i <= 12; i++) {
            const v = backTotal[i];
            html += `<td class="${v >= 5 ? 'foot-hot' : v >= 3 ? 'foot-cold' : ''}">${v}</td>`;
        }
        html += '<td colspan="4"></td></tr>';

        // 平均遗漏
        html += '<tr><td class="foot-label">平均遗漏</td>';
        for (let i = 1; i <= 35; i++) {
            html += `<td>${frontAvgOmit[i]}</td>`;
        }
        for (let i = 1; i <= 12; i++) {
            html += `<td>${backAvgOmit[i]}</td>`;
        }
        html += '<td colspan="4"></td></tr>';

        // 最大遗漏
        html += '<tr><td class="foot-label">最大遗漏</td>';
        for (let i = 1; i <= 35; i++) {
            html += `<td>${frontMaxOmit[i]}</td>`;
        }
        for (let i = 1; i <= 12; i++) {
            html += `<td>${backMaxOmit[i]}</td>`;
        }
        html += '<td colspan="4"></td></tr>';

        // 最大连出
        html += '<tr><td class="foot-label">最大连出</td>';
        for (let i = 1; i <= 35; i++) {
            html += `<td>${frontMaxConsec[i]}</td>`;
        }
        for (let i = 1; i <= 12; i++) {
            html += `<td>${backMaxConsec[i]}</td>`;
        }
        html += '<td colspan="4"></td></tr>';

        // 当前遗漏
        html += '<tr><td class="foot-label">当前遗漏</td>';
        for (let i = 1; i <= 35; i++) {
            const v = currentFrontOmit[i];
            html += `<td class="${v >= 5 ? 'foot-hot' : ''}">${v}</td>`;
        }
        for (let i = 1; i <= 12; i++) {
            const v = currentBackOmit[i];
            html += `<td class="${v >= 5 ? 'foot-hot' : ''}">${v}</td>`;
        }
        html += '<td colspan="4"></td></tr>';

        html += '</tfoot>';
        html += '</table>';

        document.getElementById('trendChart').innerHTML = html;
    },

    // 渲染频率图（分开前区/后区，含遗漏值）
    renderFreqChart() {
        const countStr = document.getElementById('freqPeriods').value;
        const data = countStr === 'all' ? [...this.data] : this.getRecentData(parseInt(countStr));
        const totalPeriods = data.length;

        // 频率统计
        const frontFreq = {};
        const backFreq = {};
        for (let i = 1; i <= 35; i++) frontFreq[i] = 0;
        for (let i = 1; i <= 12; i++) backFreq[i] = 0;

        data.forEach(d => {
            d.front.forEach(n => frontFreq[n]++);
            d.back.forEach(n => backFreq[n]++);
        });

        // 当前遗漏
        const frontOmit = {};
        const backOmit = {};
        for (let i = 1; i <= 35; i++) frontOmit[i] = this.calcOmit(i, 'front', data);
        for (let i = 1; i <= 12; i++) backOmit[i] = this.calcOmit(i, 'back', data);

        // 渲染前区
        const avgFront = totalPeriods / 35 * 5; // 理论均值 ≈ 每期5个前区
        const maxFront = Math.max(...Object.values(frontFreq), 1);
        this.renderSingleFreqChart('freqChartFront', 35, frontFreq, frontOmit, maxFront, avgFront);

        // 渲染后区
        const avgBack = totalPeriods / 12 * 2; // 理论均值 ≈ 每期2个后区
        const maxBack = Math.max(...Object.values(backFreq), 1);
        this.renderSingleFreqChart('freqChartBack', 12, backFreq, backOmit, maxBack, avgBack);
    },

    renderSingleFreqChart(containerId, maxNum, freqMap, omitMap, maxFreq, avgFreq) {
        const container = document.getElementById(containerId);
        let html = '<div style="display:flex;align-items:flex-end;gap:3px;height:180px;padding-bottom:4px;">';

        for (let i = 1; i <= maxNum; i++) {
            const freq = freqMap[i];
            const omit = omitMap[i];
            const height = maxFreq > 0 ? Math.max(3, (freq / maxFreq) * 155) : 3;

            let cls = 'cold';
            if (freq >= avgFreq) cls = 'hot';
            else if (freq >= avgFreq * 0.5) cls = 'warm';

            const minW = maxNum <= 12 ? '40px' : '24px';

            html += `
                <div class="freq-bar-wrap" style="min-width:${minW};" title="${String(i).padStart(2,'0')}: 出现${freq}次, 当前遗漏${omit}期">
                    <span class="freq-omit">${omit > 0 ? omit : ''}</span>
                    <span class="freq-value">${freq}</span>
                    <div class="freq-bar ${cls}" style="height:${height}px;max-width:${maxNum <= 12 ? '44px' : '28px'};"></div>
                    <span class="freq-label">${String(i).padStart(2, '0')}</span>
                </div>
            `;
        }

        html += '</div>';
        container.innerHTML = html;
    },

    // 遗漏详情表
    renderOmitTable() {
        const data = [...this.data];
        const totalPeriods = data.length;

        const frontFreq = {}, backFreq = {};
        const frontOmit = {}, backOmit = {};
        const frontMaxOmit = {}, backMaxOmit = {};
        const frontAvgOmit = {}, backAvgOmit = {};
        const frontConsec = {}, backConsec = {};
        const frontMaxConsec = {}, backMaxConsec = {};

        for (let i = 1; i <= 35; i++) {
            frontFreq[i] = 0; frontOmit[i] = this.calcOmit(i, 'front', data);
            frontMaxOmit[i] = 0; frontAvgOmit[i] = 0;
            frontConsec[i] = 0; frontMaxConsec[i] = 0;
        }
        for (let i = 1; i <= 12; i++) {
            backFreq[i] = 0; backOmit[i] = this.calcOmit(i, 'back', data);
            backMaxOmit[i] = 0; backAvgOmit[i] = 0;
            backConsec[i] = 0; backMaxConsec[i] = 0;
        }

        // 遍历所有数据（从旧到新）统计
        const reversed = [...data].reverse();
        const frOmit = {}, bkOmit = {};
        for (let i = 1; i <= 35; i++) frOmit[i] = 0;
        for (let i = 1; i <= 12; i++) bkOmit[i] = 0;

        reversed.forEach(d => {
            for (let i = 1; i <= 35; i++) {
                frOmit[i]++;
                if (d.front.includes(i)) {
                    frontFreq[i]++; frontConsec[i]++;
                    if (frontConsec[i] > frontMaxConsec[i]) frontMaxConsec[i] = frontConsec[i];
                    if (frOmit[i] - 1 > frontMaxOmit[i]) frontMaxOmit[i] = frOmit[i] - 1;
                    frOmit[i] = 0;
                } else { if (frontConsec[i] > 0) frontConsec[i] = 0; }
            }
            for (let i = 1; i <= 12; i++) {
                bkOmit[i]++;
                if (d.back.includes(i)) {
                    backFreq[i]++; backConsec[i]++;
                    if (backConsec[i] > backMaxConsec[i]) backMaxConsec[i] = backConsec[i];
                    if (bkOmit[i] - 1 > backMaxOmit[i]) backMaxOmit[i] = bkOmit[i] - 1;
                    bkOmit[i] = 0;
                } else { if (backConsec[i] > 0) backConsec[i] = 0; }
            }
        });

        for (let i = 1; i <= 35; i++) {
            if (frOmit[i] > frontMaxOmit[i]) frontMaxOmit[i] = frOmit[i];
            frontAvgOmit[i] = frontFreq[i] > 0 ? (totalPeriods / frontFreq[i]).toFixed(1) : totalPeriods;
        }
        for (let i = 1; i <= 12; i++) {
            if (bkOmit[i] > backMaxOmit[i]) backMaxOmit[i] = bkOmit[i];
            backAvgOmit[i] = backFreq[i] > 0 ? (totalPeriods / backFreq[i]).toFixed(1) : totalPeriods;
        }

        const renderCell = (n, freq, omit, avg, maxO, maxC, bg) => {
            const fc = freq >= 5 ? 'hot-val' : freq >= 3 ? 'warn-val' : 'cold-val';
            const oc = omit >= 5 ? 'hot-val' : omit >= 3 ? 'warn-val' : '';
            return `<td class="num-cell" style="background:${bg};">${String(n).padStart(2, '0')}</td>` +
                `<td class="${fc}">${freq}</td>` +
                `<td>${(freq / totalPeriods * 100).toFixed(1)}%</td>` +
                `<td>${avg}</td><td>${maxO}</td><td>${maxC}</td>` +
                `<td class="${oc}">${omit}</td>`;
        };

        let html = '<thead><tr>' +
            '<th>号码</th><th>次数</th><th>频率</th><th>均遗</th><th>最大遗</th><th>大连</th><th>当遗</th>' +
            '<th style="background:#e67e22;color:#fff;">号码</th><th>次数</th><th>频率</th><th>均遗</th><th>最大遗</th><th>大连</th><th>当遗</th>' +
            '<th style="background:#2980b9;color:#fff;">号码</th><th>次数</th><th>频率</th><th>均遗</th><th>最大遗</th><th>大连</th><th>当遗</th>' +
            '<th style="background:#16a085;color:#fff;">号码</th><th>次数</th><th>频率</th><th>均遗</th><th>最大遗</th><th>大连</th><th>当遗</th>' +
            '</tr></thead><tbody>';

        // 前区: 一区(01-12) | 二区(13-24) | 三区(25-35) | 后区(01-12)
        const R = 12;
        for (let r = 0; r < R; r++) {
            html += '<tr>';
            // 一区
            const n1 = 1 + r;
            html += renderCell(n1, frontFreq[n1], frontOmit[n1], frontAvgOmit[n1], frontMaxOmit[n1], frontMaxConsec[n1], '#fef5e7');
            // 二区
            const n2 = 13 + r;
            html += renderCell(n2, frontFreq[n2], frontOmit[n2], frontAvgOmit[n2], frontMaxOmit[n2], frontMaxConsec[n2], '#eaf2f8');
            // 三区
            if (r < 11) {
                const n3 = 25 + r;
                html += renderCell(n3, frontFreq[n3], frontOmit[n3], frontAvgOmit[n3], frontMaxOmit[n3], frontMaxConsec[n3], '#f4ecf7');
            } else {
                html += '<td colspan="7" style="background:#f6f6f6;"></td>';
            }
            // 后区
            const n4 = 1 + r;
            html += renderCell(n4, backFreq[n4], backOmit[n4], backAvgOmit[n4], backMaxOmit[n4], backMaxConsec[n4], '#e8f8f5');
            html += '</tr>';
        }

        html += '</tbody>';
        document.getElementById('omitTable').innerHTML = html;
    },

    // ========== 智能选号 ==========
    smartPick() {
        const strategy = document.querySelector('input[name="strategy"]:checked').value;
        const refPeriods = parseInt(document.getElementById('pickRefPeriods').value);
        const pickCount = parseInt(document.getElementById('pickCount').value);
        const refData = this.getRecentData(refPeriods);

        // 统计号码频率
        const frontFreq = {};
        const backFreq = {};
        for (let i = 1; i <= 35; i++) frontFreq[i] = 0;
        for (let i = 1; i <= 12; i++) backFreq[i] = 0;
        refData.forEach(d => {
            d.front.forEach(n => frontFreq[n]++);
            d.back.forEach(n => backFreq[n]++);
        });

        // 计算遗漏（最近一次出现距今多少期）
        const frontOmit = {};
        const backOmit = {};
        for (let i = 1; i <= 35; i++) {
            frontOmit[i] = this.calcOmit(i, 'front', refData);
        }
        for (let i = 1; i <= 12; i++) {
            backOmit[i] = this.calcOmit(i, 'back', refData);
        }

        // 排序
        const frontByFreq = Object.entries(frontFreq).sort((a, b) => b[1] - a[1]).map(e => parseInt(e[0]));
        const frontByOmit = Object.entries(frontOmit).sort((a, b) => b[1] - a[1]).map(e => parseInt(e[0]));
        const backByFreq = Object.entries(backFreq).sort((a, b) => b[1] - a[1]).map(e => parseInt(e[0]));
        const backByOmit = Object.entries(backOmit).sort((a, b) => b[1] - a[1]).map(e => parseInt(e[0]));

        const results = [];

        for (let t = 0; t < pickCount; t++) {
            let frontPool, backPool, tag, tagClass;

            switch (strategy) {
                case 'hot':
                    // 热号优先：从前15个热号中随机选5个
                    frontPool = frontByFreq.slice(0, 15);
                    backPool = backByFreq.slice(0, 6);
                    tag = '热号策略';
                    tagClass = 'hot';
                    break;
                case 'cold':
                    // 冷号回补：从后15个冷号中随机选5个
                    frontPool = frontByFreq.slice(-15);
                    backPool = backByFreq.slice(-6);
                    tag = '冷号策略';
                    tagClass = 'cold';
                    break;
                case 'balanced':
                    // 冷热均衡：热号3+冷号2
                    const hotFront = this.shuffleArray([...frontByFreq.slice(0, 10)]);
                    const coldFront = this.shuffleArray([...frontByFreq.slice(-10)]);
                    const hotBack = this.shuffleArray([...backByFreq.slice(0, 5)]);
                    const coldBack = this.shuffleArray([...backByFreq.slice(-5)]);
                    const frontPick = [...hotFront.slice(0, 3), ...coldFront.slice(0, 2)].sort((a, b) => a - b);
                    const backPick = [...hotBack.slice(0, 1), ...coldBack.slice(0, 1)].sort((a, b) => a - b);
                    results.push({ front: frontPick, back: backPick, tag: '均衡策略', tagClass: 'balanced' });
                    continue;
                case 'omit':
                    // 遗漏回补
                    frontPool = frontByOmit.slice(0, 15);
                    backPool = backByOmit.slice(0, 6);
                    tag = '遗漏策略';
                    tagClass = 'omit';
                    break;
            }

            const selectedFront = this.pickFromPool(frontPool, 5);
            const selectedBack = this.pickFromPool(backPool, 2);
            results.push({ front: selectedFront, back: selectedBack, tag, tagClass });
        }

        this.renderTicketResults('smartPickResult', results);
    },

    // 计算遗漏期数
    calcOmit(num, zone, refData) {
        for (let i = 0; i < refData.length; i++) {
            const numbers = zone === 'front' ? refData[i].front : refData[i].back;
            if (numbers.includes(num)) return i;
        }
        return refData.length;
    },

    // 从号码池中随机选择
    pickFromPool(pool, count) {
        const shuffled = this.shuffleArray([...pool]);
        return shuffled.slice(0, count).sort((a, b) => a - b);
    },

    // Fisher-Yates 洗牌
    shuffleArray(arr) {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    },

    // ========== 随机选号 ==========
    randomPick() {
        const count = parseInt(document.getElementById('randomCount').value);
        const results = [];

        for (let i = 0; i < count; i++) {
            const front = this.pickRandom(35, 5);
            const back = this.pickRandom(12, 2);
            results.push({ front, back, tag: '随机选号', tagClass: 'hot' });
        }

        this.renderTicketResults('randomResult', results);
    },

    pickRandom(max, count) {
        const arr = [];
        for (let i = 1; i <= max; i++) arr.push(i);
        this.shuffleArray(arr);
        return arr.slice(0, count).sort((a, b) => a - b);
    },

    changeRandomCount(delta) {
        const input = document.getElementById('randomCount');
        let val = parseInt(input.value) + delta;
        if (val < 1) val = 1;
        if (val > 50) val = 50;
        input.value = val;
    },

    // ========== 渲染号码卡片 ==========
    renderTicketResults(containerId, results) {
        const container = document.getElementById(containerId);

        if (results.length === 0) {
            container.innerHTML = '<p class="placeholder-text">暂无结果</p>';
            return;
        }

        container.innerHTML = results.map((r, idx) => `
            <div class="ticket-card" style="animation-delay:${idx * 0.08}s">
                <div class="ticket-title">第 ${idx + 1} 注</div>
                <div class="ticket-balls">
                    ${r.front.map(n => `<span class="ball ball-front">${String(n).padStart(2, '0')}</span>`).join('')}
                    <span class="ticket-divider"></span>
                    ${r.back.map(n => `<span class="ball ball-back">${String(n).padStart(2, '0')}</span>`).join('')}
                </div>
                <span class="ticket-tag ${r.tagClass}">${r.tag}</span>
            </div>
        `).join('');
    },

    // Toast 提示
    showToast(msg) {
        const toast = document.getElementById('toast');
        toast.textContent = msg;
        toast.classList.add('show');
        clearTimeout(toast._timeout);
        toast._timeout = setTimeout(() => toast.classList.remove('show'), 2000);
    }
};

// 启动应用
document.addEventListener('DOMContentLoaded', () => App.init());
