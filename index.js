(function () {
    const STORAGE_KEY = 'strawberry_settings_v1';
    const VALID_STYLES = ['pebble', 'honey', 'wood', 'paper', 'rain', 'silent_red'];
    const defaults = {
        audio: {
            mode: 'asmr', // asmr | vibrate | silent
            keySound: true,
            tapSound: true,
            volume: 0.7,
            style: 'pebble',
        },
    };

    function deepMerge(target, source) {
        const out = Object.assign({}, target);
        if (!source || typeof source !== 'object') return out;
        out.audio = Object.assign({}, target.audio, source.audio || {});
        if (!VALID_STYLES.includes(out.audio.style)) {
            out.audio.style = 'pebble';
        }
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
    let noiseBuffer = null;
    let testKeyIndex = 0;

    function reloadApp(clearCache = false) {
        if (window.STAndroid && typeof window.STAndroid.reloadApp === 'function') {
            window.STAndroid.reloadApp(Boolean(clearCache));
        } else {
            window.location.reload();
        }
    }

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
        play: (type = 'tap', keyName = '') => playFeedback(type, keyName),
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
        if (audioCtx && !noiseBuffer) {
            // 부드러운 핑크/브라운 혼합 노이즈 버퍼 (자연스러운 마찰감·공기감)
            const length = Math.floor(audioCtx.sampleRate * 0.4);
            const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
            const data = buffer.getChannelData(0);
            let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
            for (let i = 0; i < length; i++) {
                const white = Math.random() * 2 - 1;
                b0 = 0.997 * b0 + white * 0.029;
                b1 = 0.985 * b1 + white * 0.032;
                b2 = 0.950 * b2 + white * 0.048;
                b3 = 0.850 * b3 + white * 0.08;
                data[i] = (b0 + b1 + b2 + b3 + white * 0.14) * 1.45;
            }
            noiseBuffer = buffer;
        }
    }

    function doVibrate(ms) {
        if (window.STAndroid && window.STAndroid.vibrate) {
            window.STAndroid.vibrate(ms);
        } else if (navigator.vibrate) {
            navigator.vibrate(ms);
        }
    }

    // 노이즈 버스트 (표면 질감, 키캡 마찰, 종이 사각거림)
    function playNoise(now, duration, filterType, freqStart, freqEnd, q, gainPeak, attack = 0.002) {
        if (!audioCtx || !noiseBuffer) return;
        const src = audioCtx.createBufferSource();
        src.buffer = noiseBuffer;

        const filter = audioCtx.createBiquadFilter();
        filter.type = filterType;
        filter.Q.setValueAtTime(q, now);
        filter.frequency.setValueAtTime(freqStart, now);
        if (freqEnd && freqEnd !== freqStart) {
            filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
        }

        const gain = audioCtx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(gainPeak, now + attack);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(audioCtx.destination);
        const offset = Math.random() * 0.18;
        src.start(now, offset, duration + 0.02);
        src.stop(now + duration + 0.03);
    }

    // 바디 공명 톤 (조약돌·우드·꿀 키보드 울림)
    function playTone(now, duration, waveType, freqStart, freqEnd, gainPeak, attack = 0.002) {
        if (!audioCtx) return;
        const osc = audioCtx.createOscillator();
        osc.type = waveType;
        osc.frequency.setValueAtTime(freqStart, now);
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);

        const gain = audioCtx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(gainPeak, now + attack);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + duration + 0.015);
    }

    function playFeedback(type, keyName = '') {
        const a = settings.audio;
        if (type === 'key' && !a.keySound) return;
        if (type === 'tap' && !a.tapSound) return;
        if (a.mode === 'silent') return;

        if (a.mode === 'vibrate') {
            if (type === 'key') {
                doVibrate(keyName === 'Enter' ? 18 : keyName === ' ' ? 15 : 10);
            } else {
                doVibrate(14);
            }
            return;
        }

        try {
            ensureCtx();
            if (!audioCtx) return;

            const now = audioCtx.currentTime;
            const vol = Math.max(0.01, Math.min(1, Number(a.volume) || 0.7));
            const rand = 0.91 + Math.random() * 0.18;
            const vRand = 0.86 + Math.random() * 0.24;
            const style = VALID_STYLES.includes(a.style) ? a.style : 'pebble';

            // 특수 키 음높이·무게감 차이
            let pMul = 1.0;
            let bodyBoost = 1.0;
            if (type === 'key') {
                if (keyName === ' ' || keyName === 'Space') {
                    pMul = 0.76;
                    bodyBoost = 1.25;
                } else if (keyName === 'Enter') {
                    pMul = 0.88;
                    bodyBoost = 1.28;
                } else if (keyName === 'Backspace') {
                    pMul = 1.15;
                    bodyBoost = 0.9;
                }
            }
            const p = rand * pMul;
            const isTap = type === 'tap';
            const tapScale = isTap ? 0.72 : 1.0;

            if (style === 'pebble') {
                // 조약돌 타건: 단단한 바디 울림 + 또렷한 조약돌 스냅 + 짧은 반향
                playTone(now, 0.048, 'sine', 290 * p, 95 * pMul, 0.24 * vol * bodyBoost * vRand * tapScale, 0.0015);
                playTone(now, 0.022, 'triangle', 560 * p, 240 * pMul, 0.10 * vol * vRand * tapScale, 0.001);
                playNoise(now, 0.024, 'bandpass', 2100 * p, 900, 2.4, 0.26 * vol * vRand * tapScale, 0.0015);
                if (!isTap) {
                    playNoise(now + 0.026, 0.016, 'bandpass', 1500 * p, 700, 1.8, 0.07 * vol, 0.002);
                }
            } else if (style === 'honey') {
                // 꿀 키보드: 쫀득·크리미한 저음 바디 + 부드러운 점착 릴리즈
                playTone(now, 0.068, 'sine', 165 * p, 56 * pMul, 0.29 * vol * bodyBoost * vRand * tapScale, 0.004);
                playTone(now + 0.004, 0.045, 'triangle', 260 * p, 88 * pMul, 0.11 * vol * vRand * tapScale, 0.004);
                playNoise(now, 0.036, 'lowpass', 880 * p, 280, 1.1, 0.22 * vol * vRand * tapScale, 0.004);
                if (!isTap) {
                    // 키에서 손이 떨어질 때의 쫀득한 잔향
                    playNoise(now + 0.032, 0.022, 'bandpass', 1150 * p, 520, 1.5, 0.09 * vol, 0.004);
                }
            } else if (style === 'wood') {
                // 우드 키보드: 따뜻한 중저음 목재 공명 + 매트한 나무 탭
                playTone(now, 0.058, 'triangle', 215 * p, 78 * pMul, 0.25 * vol * bodyBoost * vRand * tapScale, 0.0025);
                playTone(now, 0.036, 'sine', 430 * p, 190 * pMul, 0.11 * vol * vRand * tapScale, 0.002);
                playNoise(now, 0.026, 'bandpass', 980 * p, 420, 1.9, 0.22 * vol * vRand * tapScale, 0.002);
                if (!isTap) {
                    playNoise(now + 0.022, 0.015, 'lowpass', 640 * p, 260, 0.9, 0.08 * vol, 0.002);
                }
            } else if (style === 'paper') {
                // 종이에 쓰는 소리: 연필·만년필 사각거림 (길고 부드러운 마찰)
                const dur = isTap ? 0.052 : 0.082;
                playNoise(now, dur, 'bandpass', 1950 * p, 1150 * p, 1.2, 0.26 * vol * vRand * tapScale, 0.008);
                playNoise(now + 0.01, dur * 0.75, 'highpass', 3200 * p, 2100 * p, 0.8, 0.09 * vol * tapScale, 0.008);
                playTone(now, 0.028, 'sine', 140 * p, 70, 0.045 * vol * bodyBoost * tapScale, 0.004);
            } else if (style === 'rain') {
                // 빗방울 톡톡: 맑고 포근한 작은 수면 방울
                playTone(now, 0.082, 'sine', 460 * p, 840 * p, 0.18 * vol * vRand * tapScale, 0.005);
                playTone(now + 0.008, 0.045, 'sine', 690 * p, 520 * p, 0.05 * vol * tapScale, 0.005);
                playNoise(now, 0.022, 'bandpass', 2400 * p, 1100, 2.6, 0.08 * vol * tapScale, 0.003);
            } else if (style === 'silent_red') {
                // 저소음 적축: 솜·흡음재로 감싼 조용하고 폭신한 타건
                playTone(now, 0.042, 'sine', 135 * p, 52 * pMul, 0.16 * vol * bodyBoost * vRand * tapScale, 0.005);
                playNoise(now, 0.026, 'lowpass', 580 * p, 220, 0.7, 0.14 * vol * vRand * tapScale, 0.005);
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

        document.addEventListener('keydown', (e) => {
            if (e.repeat) return;
            playFeedback('key', e.key || '');
        }, true);
        document.addEventListener('click', (e) => {
            if (e.target && e.target.closest('button, a, .menu_button, .fa-solid, .interactable, .inline-drawer-toggle')) {
                if (e.target.closest('#sb_test_key, #sb_test_tap')) return;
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
                    <div class="st-section-title">🎧 오디오 &amp; 진동</div>
                    <label class="st-field">
                        동작 모드
                        <select id="sb_asmr_mode" class="text_pole">
                            <option value="asmr">ASMR 사운드</option>
                            <option value="vibrate">진동 모드</option>
                            <option value="silent">무음</option>
                        </select>
                    </label>
                    <label class="st-field">
                        ASMR 음색
                        <select id="sb_asmr_style" class="text_pole">
                            <option value="pebble">🪨 조약돌 타건 (도글도글)</option>
                            <option value="honey">🍯 꿀 키보드 (쫀득·크리미)</option>
                            <option value="wood">🪵 우드 키보드 (따뜻한 목재)</option>
                            <option value="paper">✍️ 종이에 쓰는 소리 (사각사각)</option>
                            <option value="rain">🌧️ 빗방울 톡톡</option>
                            <option value="silent_red">☁️ 저소음 적축 (폭신한 무소음감)</option>
                        </select>
                    </label>
                    <label class="st-field">
                        볼륨: <span id="sb_asmr_vol_text">${Math.round(a.volume * 100)}%</span>
                        <input id="sb_asmr_volume" type="range" min="0.1" max="1" step="0.05" value="${a.volume}">
                    </label>
                    <label class="checkbox_label">
                        <input id="sb_asmr_key" type="checkbox" ${a.keySound ? 'checked' : ''}>
                        <span>타자 칠 때 소리/진동</span>
                    </label>
                    <label class="checkbox_label">
                        <input id="sb_asmr_tap" type="checkbox" ${a.tapSound ? 'checked' : ''}>
                        <span>버튼·아이콘 누를 때 소리/진동</span>
                    </label>
                    <div class="st-btn-row">
                        <button id="sb_test_key" class="menu_button" type="button">⌨️ 타건 테스트</button>
                        <button id="sb_test_tap" class="menu_button" type="button">🖱️ 클릭 테스트</button>
                    </div>
                </div>

                <!-- 섹션 2: 앱 관리 (새로고침) -->
                <div class="st-section" data-module="app">
                    <div class="st-section-title">🔄 앱 관리</div>
                    <div class="st-btn-stack">
                        <button id="sb_app_reload" class="menu_button" type="button">🔄 앱 새로고침</button>
                        <button id="sb_app_reload_cache" class="menu_button" type="button">🧹 캐시 삭제 후 새로고침</button>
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
        styleEl.value = VALID_STYLES.includes(a.style) ? a.style : 'pebble';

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
            const sampleKeys = ['a', ' ', 'Backspace', 'Enter'];
            const key = sampleKeys[testKeyIndex % sampleKeys.length];
            testKeyIndex++;
            playFeedback('key', key);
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
