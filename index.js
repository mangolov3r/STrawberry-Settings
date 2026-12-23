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
    };

    function deepMerge(target, source) {
        const out = Object.assign({}, target);
        if (!source || typeof source !== 'object') return out;
        out.audio = Object.assign({}, target.audio, source.audio || {});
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

    function reloadApp(clearCache = false) {
        if (window.STAndroid && typeof window.STAndroid.reloadApp === 'function') {
            window.STAndroid.reloadApp(Boolean(clearCache));
        } else {
            window.location.reload();
        }
    }

    // 외부(콘솔, 다른 스크립트 등)에서 호출할 수 있는 공용 API
    window.STrawberry = {
        getSettings: () => settings,
        toggleSettings: toggleSettingsPanel,
        reloadApp,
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

    function getContextSafe() {
        try {
            if (window.SillyTavern && typeof window.SillyTavern.getContext === 'function') {
                return window.SillyTavern.getContext();
            }
        } catch (e) {}
        return null;
    }

    function toggleSettingsPanel() {
        addSettingsUI();
        const panel = document.getElementById('strawberry_settings_panel');
        if (!panel) {
            window.STrawberry.toast('설정창을 찾을 수 없습니다.');
            return;
        }

        const extDrawer = document.getElementById('rm_extensions_block');
        const extButton = document.getElementById('extensions-settings-button');
        const extToggle = extButton ? extButton.querySelector('.drawer-toggle') : null;
        const extIsOpen = extDrawer && extDrawer.classList.contains('openDrawer');

        const header = panel.querySelector('.inline-drawer-toggle');
        const content = panel.querySelector('.inline-drawer-content');
        const isPanelOpen = content && content.style.display !== 'none' && content.offsetParent !== null;

        if (!extIsOpen && extToggle) {
            extToggle.click();
        }

        setTimeout(() => {
            if (!isPanelOpen && header && content && content.style.display === 'none') {
                header.click();
            } else if (extIsOpen && isPanelOpen && header) {
                header.click();
            }
            if (!isPanelOpen) {
                panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }, extIsOpen ? 0 : 120);
    }

    function registerSlashCommands() {
        const ctx = getContextSafe();
        if (!ctx || typeof ctx.registerSlashCommand !== 'function') return;
        try {
            ctx.registerSlashCommand(
                'sb-settings',
                () => {
                    toggleSettingsPanel();
                    return '';
                },
                ['strawberry'],
                '🍓STrawberry Settings 창을 열거나 닫습니다.',
                true,
                true
            );
            ctx.registerSlashCommand(
                'sb-reload',
                (args, value) => {
                    const clear = String(value || args || '').trim().toLowerCase() === 'cache';
                    reloadApp(clear);
                    return '';
                },
                [],
                'STrawberry 앱을 새로고침합니다. (/sb-reload cache 시 캐시 삭제 후 새로고침)',
                true,
                true
            );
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

                <!-- 섹션 2: 앱 관리 (새로고침) -->
                <div class="st-section" data-module="app">
                    <div class="st-section-title">🔄 앱 관리</div>
                    <div class="st-btn-row">
                        <button id="sb_app_reload" class="menu_button" type="button">앱 새로고침</button>
                        <button id="sb_app_reload_cache" class="menu_button" type="button">캐시 삭제 후 새로고침</button>
                    </div>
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

        document.getElementById('sb_app_reload').addEventListener('click', (e) => {
            e.stopPropagation();
            reloadApp(false);
        });
        document.getElementById('sb_app_reload_cache').addEventListener('click', (e) => {
            e.stopPropagation();
            reloadApp(true);
        });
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
