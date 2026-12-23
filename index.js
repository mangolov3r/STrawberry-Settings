(function () {
    const STORAGE_KEY = 'strawberry_settings_v1';
    const defaults = {
        audio: {
            mode: 'asmr', // asmr | vibrate | silent
            keySound: true,
            tapSound: true,
            volume: 0.6,
            style: 'soft', // soft | water | mechanical
        },
        qrSnippets: [
            {
                id: 'preset_asmr',
                name: 'ASMR 모드 켜기',
                type: 'slash',
                code: '/sb-mode asmr',
            },
            {
                id: 'preset_vibrate',
                name: '진동 모드 켜기',
                type: 'slash',
                code: '/sb-mode vibrate',
            },
            {
                id: 'preset_silent',
                name: '무음 모드 켜기',
                type: 'slash',
                code: '/sb-mode silent',
            },
        ],
    };

    function deepMerge(target, source) {
        const out = Object.assign({}, target);
        if (!source || typeof source !== 'object') return out;
        out.audio = Object.assign({}, target.audio, source.audio || {});
        out.qrSnippets = Array.isArray(source.qrSnippets) ? source.qrSnippets : target.qrSnippets;
        return out;
    }

    function loadSettings() {
        try {
            return deepMerge(defaults, JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'));
        } catch (e) {
            return deepMerge(defaults, {});
        }
    }

    function saveSettings() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
            if (window.STAndroid && window.STAndroid.setSoundMode) {
                window.STAndroid.setSoundMode(settings.audio.mode);
            }
        } catch (e) {}
    }

    let settings = loadSettings();
    let audioCtx = null;

    // 외부(QR, 콘솔 등)에서 호출할 수 있는 공용 API
    window.STrawberry = {
        getSettings: () => settings,
        setMode: (mode) => {
            if (!['asmr', 'vibrate', 'silent'].includes(mode)) return;
            settings.audio.mode = mode;
            saveSettings();
            const el = document.getElementById('sb_asmr_mode');
            if (el) el.value = mode;
        },
        play: (type = 'tap') => playFeedback(type),
        toast: (msg) => {
            if (window.toastr && toastr.info) toastr.info(msg, 'STrawberry');
            else console.log('[STrawberry]', msg);
        },
    };

    function ensureCtx() {
        if (!audioCtx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (AC) audioCtx = new AC();
        }
        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
    }

    function doVibrate(ms) {
        if (window.STAndroid && window.STAndroid.vibrate) {
            window.STAndroid.vibrate(ms);
        } else if (navigator.vibrate) {
            navigator.vibrate(ms);
        }
    }

    function playFeedback(type) {
        const a = settings.audio;
        if (type === 'key' && !a.keySound) return;
        if (type === 'tap' && !a.tapSound) return;
        if (a.mode === 'silent') return;

        if (a.mode === 'vibrate') {
            doVibrate(type === 'key' ? 12 : 20);
            return;
        }

        try {
            ensureCtx();
            if (!audioCtx) return;
            const now = audioCtx.currentTime;
            const osc = audioCtx.createOscillator();
            const gain = audioCtx.createGain();
            const filter = audioCtx.createBiquadFilter();
            const vol = Math.max(0.01, Math.min(1, Number(a.volume) || 0.6));

            if (type === 'key') {
                if (a.style === 'mechanical') {
                    osc.type = 'square';
                    osc.frequency.setValueAtTime(320 + Math.random() * 60, now);
                    osc.frequency.exponentialRampToValueAtTime(110, now + 0.03);
                    filter.type = 'lowpass';
                    filter.frequency.setValueAtTime(1200, now);
                    gain.gain.setValueAtTime(0.06 * vol, now);
                    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
                } else if (a.style === 'water') {
                    osc.type = 'sine';
                    osc.frequency.setValueAtTime(360 + Math.random() * 80, now);
                    osc.frequency.exponentialRampToValueAtTime(200, now + 0.045);
                    filter.type = 'lowpass';
                    filter.frequency.setValueAtTime(1000, now);
                    gain.gain.setValueAtTime(0.09 * vol, now);
                    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
                } else {
                    osc.type = 'triangle';
                    osc.frequency.setValueAtTime(160 + Math.random() * 40, now);
                    osc.frequency.exponentialRampToValueAtTime(55, now + 0.045);
                    filter.type = 'lowpass';
                    filter.frequency.setValueAtTime(650, now);
                    gain.gain.setValueAtTime(0.11 * vol, now);
                    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
                }
                osc.connect(filter);
                filter.connect(gain);
                gain.connect(audioCtx.destination);
                osc.start(now);
                osc.stop(now + 0.06);
            } else {
                osc.type = 'sine';
                osc.frequency.setValueAtTime(a.style === 'mechanical' ? 520 : 420, now);
                osc.frequency.exponentialRampToValueAtTime(180, now + 0.035);
                gain.gain.setValueAtTime(0.09 * vol, now);
                gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
                osc.connect(gain);
                gain.connect(audioCtx.destination);
                osc.start(now);
                osc.stop(now + 0.045);
            }
        } catch (e) {}
    }

    // 실리태번 기본 Slash Command / QR 연동
    function getContextSafe() {
        try {
            if (window.SillyTavern && typeof window.SillyTavern.getContext === 'function') {
                return window.SillyTavern.getContext();
            }
        } catch (e) {}
        return null;
    }

    async function runSnippet(snippet) {
        if (!snippet || !snippet.code) return;
        const code = snippet.code.trim();

        if (snippet.type === 'js') {
            try {
                const fn = new Function('STrawberry', 'context', code);
                await fn(window.STrawberry, getContextSafe());
                window.STrawberry.toast(`실행 완료: ${snippet.name}`);
            } catch (e) {
                window.STrawberry.toast(`JS 오류: ${e.message}`);
            }
            return;
        }

        // slash / STscript 실행
        const ctx = getContextSafe();
        if (code.startsWith('/sb-mode ')) {
            const mode = code.replace('/sb-mode ', '').trim();
            window.STrawberry.setMode(mode);
            window.STrawberry.toast(`모드 변경: ${mode}`);
            return;
        }
        if (code.startsWith('/sb-play')) {
            const type = code.replace('/sb-play', '').trim() || 'tap';
            window.STrawberry.play(type);
            return;
        }

        if (ctx && typeof ctx.executeSlashCommandsWithOptions === 'function') {
            await ctx.executeSlashCommandsWithOptions(code);
        } else if (ctx && typeof ctx.executeSlashCommands === 'function') {
            await ctx.executeSlashCommands(code);
        } else {
            window.STrawberry.toast('슬래시 명령어 실행기를 찾을 수 없습니다. QR 버튼에 직접 붙여넣어 주세요.');
        }
    }

    // 실리태번 기본 QR(Quick Reply) 세트에 직접 추가 시도
    async function addToSillyTavernQR(snippet) {
        const label = (snippet.name || 'STrawberry').trim();
        const message = snippet.type === 'js'
            ? `/echo JS 스니펫은 STrawberry 설정에서 실행하세요`
            : snippet.code.trim();

        const ctx = getContextSafe();
        const safeLabel = label.replace(/\|/g, ' ');
        const qrApi = window.quickReplyApi;

        try {
            if (qrApi && typeof qrApi.createQuickReply === 'function') {
                await qrApi.createQuickReply(undefined, safeLabel, { message });
                window.STrawberry.toast(`QR 추가됨: ${safeLabel}`);
                return;
            }
        } catch (e) {}

        // fallback: QR 생성용 슬래시 명령어 실행
        if (ctx && typeof ctx.executeSlashCommands === 'function') {
            const escaped = message.replace(/"/g, '\\"');
            await ctx.executeSlashCommands(`/qr-create label="${safeLabel}" ${escaped}`);
            window.STrawberry.toast(`QR 생성 명령 전송: ${safeLabel}`);
            return;
        }

        // 최종 fallback: 클립보드 복사
        try {
            await navigator.clipboard.writeText(message);
            window.STrawberry.toast('코드를 복사했습니다. QR 메뉴에서 직접 붙여넣어 주세요.');
        } catch (e) {
            window.STrawberry.toast('직접 QR에 붙여넣어 주세요: ' + message);
        }
    }

    function registerSlashCommands() {
        const ctx = getContextSafe();
        if (!ctx || typeof ctx.registerSlashCommand !== 'function') return;
        try {
            ctx.registerSlashCommand(
                'sb-mode',
                (args, value) => {
                    const mode = String(value || args || '').trim().toLowerCase();
                    if (!['asmr', 'vibrate', 'silent'].includes(mode)) {
                        return '사용법: /sb-mode asmr | vibrate | silent';
                    }
                    window.STrawberry.setMode(mode);
                    return `STrawberry 모드 → ${mode}`;
                },
                [],
                'STrawberry 오디오/진동 모드를 변경합니다 (asmr / vibrate / silent).',
                true,
                true
            );
            ctx.registerSlashCommand(
                'sb-play',
                (args, value) => {
                    const type = String(value || args || 'tap').trim();
                    window.STrawberry.play(type === 'key' ? 'key' : 'tap');
                    return '';
                },
                [],
                'STrawberry ASMR 효과음 또는 진동을 재생합니다 (key / tap).',
                true,
                true
            );
        } catch (e) {}
    }

    function bindEvents() {
        if (window.__strawberryAsmrBound) return;
        window.__strawberryAsmrBound = true;

        const oldBtn = document.getElementById('__st_asmr_btn');
        if (oldBtn) oldBtn.remove();

        document.addEventListener('keydown', () => playFeedback('key'), true);
        document.addEventListener('click', (e) => {
            if (e.target && e.target.closest('button, a, .menu_button, .fa-solid, .interactable, .inline-drawer-toggle')) {
                playFeedback('tap');
            }
        }, true);
    }

    function renderQrList() {
        const listEl = document.getElementById('sb_qr_list');
        if (!listEl) return;
        listEl.innerHTML = '';

        settings.qrSnippets.forEach((item, idx) => {
            const row = document.createElement('div');
            row.className = 'st-qr-item';

            const name = document.createElement('span');
            name.className = 'st-qr-item-name';
            name.textContent = `[${item.type.toUpperCase()}] ${item.name}`;

            const actions = document.createElement('div');
            actions.style.display = 'flex';
            actions.style.gap = '4px';

            const runBtn = document.createElement('button');
            runBtn.className = 'menu_button';
            runBtn.type = 'button';
            runBtn.textContent = '실행';
            runBtn.addEventListener('click', () => runSnippet(item));

            const qrBtn = document.createElement('button');
            qrBtn.className = 'menu_button';
            qrBtn.type = 'button';
            qrBtn.textContent = 'QR추가';
            qrBtn.addEventListener('click', () => addToSillyTavernQR(item));

            const delBtn = document.createElement('button');
            delBtn.className = 'menu_button';
            delBtn.type = 'button';
            delBtn.textContent = '삭제';
            delBtn.addEventListener('click', () => {
                settings.qrSnippets.splice(idx, 1);
                saveSettings();
                renderQrList();
            });

            actions.appendChild(runBtn);
            actions.appendChild(qrBtn);
            actions.appendChild(delBtn);
            row.appendChild(name);
            row.appendChild(actions);
            listEl.appendChild(row);
        });
    }

    function addSettingsUI() {
        const container = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
        if (!container || document.getElementById('strawberry_settings_panel')) return;

        const a = settings.audio;
        const html = `
        <div id="strawberry_settings_panel" class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>🍓STrawberry Settings</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content" style="padding: 8px 0;">

                <!-- 섹션 1: 오디오 & 진동 -->
                <div class="st-section" data-module="audio">
                    <div class="st-section-title">🎧 오디오 & 진동</div>
                    <label style="display:block; margin-bottom:6px;">
                        동작 모드
                        <select id="sb_asmr_mode" class="text_pole" style="margin-top:4px;">
                            <option value="asmr">ASMR 사운드</option>
                            <option value="vibrate">진동 모드</option>
                            <option value="silent">무음</option>
                        </select>
                    </label>
                    <label style="display:block; margin-bottom:6px;">
                        ASMR 음색
                        <select id="sb_asmr_style" class="text_pole" style="margin-top:4px;">
                            <option value="soft">부드러운 우드/저음</option>
                            <option value="water">맑은 물방울</option>
                            <option value="mechanical">가벼운 기계식</option>
                        </select>
                    </label>
                    <label style="display:block; margin-bottom:8px;">
                        볼륨: <span id="sb_asmr_vol_text">${Math.round(a.volume * 100)}%</span>
                        <input id="sb_asmr_volume" type="range" min="0.1" max="1" step="0.05" value="${a.volume}" style="width:100%; margin-top:4px;">
                    </label>
                    <label class="checkbox_label" style="margin-bottom:6px;">
                        <input id="sb_asmr_key" type="checkbox" ${a.keySound ? 'checked' : ''}>
                        <span>타자 칠 때 소리/진동</span>
                    </label>
                    <label class="checkbox_label" style="margin-bottom:6px;">
                        <input id="sb_asmr_tap" type="checkbox" ${a.tapSound ? 'checked' : ''}>
                        <span>버튼·아이콘 누를 때 소리/진동</span>
                    </label>
                    <div class="st-btn-row">
                        <button id="sb_test_key" class="menu_button" type="button">타건 테스트</button>
                        <button id="sb_test_tap" class="menu_button" type="button">클릭 테스트</button>
                    </div>
                </div>

                <!-- 섹션 2: QR(Quick Reply) 코드 추가 & 연동 -->
                <div class="st-section" data-module="qr">
                    <div class="st-section-title">⚡ QR(Quick Reply) 코드 추가</div>
                    <input id="sb_qr_name" class="text_pole" type="text" placeholder="QR 버튼 이름" style="margin-bottom:6px;">
                    <select id="sb_qr_type" class="text_pole" style="margin-bottom:6px;">
                        <option value="slash">STscript / 슬래시 명령어</option>
                        <option value="js">JavaScript 코드 (설정창에서 실행)</option>
                    </select>
                    <textarea id="sb_qr_code" class="text_pole st-code-box" placeholder="예: /sb-mode vibrate 또는 /echo 안녕!"></textarea>
                    <div class="st-btn-row">
                        <button id="sb_qr_save" class="menu_button" type="button">목록에 저장</button>
                        <button id="sb_qr_push" class="menu_button" type="button">바로 QR에 추가</button>
                    </div>
                    <div id="sb_qr_list" style="margin-top:8px;"></div>
                </div>

                <!-- 새 기능은 여기에 .st-section 블록을 추가해 확장할 수 있습니다 -->
            </div>
        </div>`;

        container.insertAdjacentHTML('beforeend', html);

        const modeEl = document.getElementById('sb_asmr_mode');
        const styleEl = document.getElementById('sb_asmr_style');
        const volEl = document.getElementById('sb_asmr_volume');
        const volText = document.getElementById('sb_asmr_vol_text');
        const keyEl = document.getElementById('sb_asmr_key');
        const tapEl = document.getElementById('sb_asmr_tap');

        modeEl.value = a.mode;
        styleEl.value = a.style;

        modeEl.addEventListener('change', () => { settings.audio.mode = modeEl.value; saveSettings(); playFeedback('tap'); });
        styleEl.addEventListener('change', () => { settings.audio.style = styleEl.value; saveSettings(); playFeedback('key'); });
        volEl.addEventListener('input', () => {
            settings.audio.volume = parseFloat(volEl.value);
            volText.textContent = Math.round(settings.audio.volume * 100) + '%';
            saveSettings();
        });
        keyEl.addEventListener('change', () => { settings.audio.keySound = keyEl.checked; saveSettings(); });
        tapEl.addEventListener('change', () => { settings.audio.tapSound = tapEl.checked; saveSettings(); });

        document.getElementById('sb_test_key').addEventListener('click', (e) => {
            e.stopPropagation();
            playFeedback('key');
        });
        document.getElementById('sb_test_tap').addEventListener('click', (e) => {
            e.stopPropagation();
            playFeedback('tap');
        });

        // QR 코드 저장 / 바로 추가
        document.getElementById('sb_qr_save').addEventListener('click', () => {
            const name = document.getElementById('sb_qr_name').value.trim();
            const type = document.getElementById('sb_qr_type').value;
            const code = document.getElementById('sb_qr_code').value.trim();
            if (!name || !code) {
                window.STrawberry.toast('이름과 코드를 모두 입력해 주세요.');
                return;
            }
            settings.qrSnippets.push({
                id: 'qr_' + Date.now(),
                name,
                type,
                code,
            });
            saveSettings();
            renderQrList();
            document.getElementById('sb_qr_name').value = '';
            document.getElementById('sb_qr_code').value = '';
            window.STrawberry.toast(`저장됨: ${name}`);
        });

        document.getElementById('sb_qr_push').addEventListener('click', async () => {
            const name = document.getElementById('sb_qr_name').value.trim();
            const type = document.getElementById('sb_qr_type').value;
            const code = document.getElementById('sb_qr_code').value.trim();
            if (!name || !code) {
                window.STrawberry.toast('이름과 코드를 모두 입력해 주세요.');
                return;
            }
            await addToSillyTavernQR({ name, type, code });
        });

        renderQrList();
    }

    jQuery(() => {
        bindEvents();
        registerSlashCommands();
        addSettingsUI();
        setTimeout(() => {
            registerSlashCommands();
            addSettingsUI();
        }, 1500);
    });
})();
