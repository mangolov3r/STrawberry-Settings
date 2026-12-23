(function () {
    const STORAGE_KEY = 'strawberry_settings_v1';
    const VALID_STYLES = ['thock', 'soft', 'water', 'bubble', 'typewriter', 'paper'];
    const defaults = {
        audio: {
            mode: 'asmr', // asmr | vibrate | silent
            keySound: true,
            tapSound: true,
            volume: 0.65,
            style: 'thock',
        },
    };

    function deepMerge(target, source) {
        const out = Object.assign({}, target);
        if (!source || typeof source !== 'object') return out;
        out.audio = Object.assign({}, target.audio, source.audio || {});
        if (!VALID_STYLES.includes(out.audio.style)) {
            out.audio.style = 'thock';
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
            // 부드러운 핑크 노이즈 버퍼 1회 생성 (타건 마찰음/공기감용)
            const length = Math.floor(audioCtx.sampleRate * 0.25);
            const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
            const data = buffer.getChannelData(0);
            let b0 = 0, b1 = 0, b2 = 0;
            for (let i = 0; i < length; i++) {
                const white = Math.random() * 2 - 1;
                b0 = 0.997 * b0 + white * 0.029;
                b1 = 0.985 * b1 + white * 0.032;
                b2 = 0.950 * b2 + white * 0.048;
                data[i] = (b0 + b1 + b2 + white * 0.18) * 1.4;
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

    // 노이즈 버스트 유틸 (마찰음/타격 질감)
    function playNoiseBurst(now, duration, filterType, freqStart, freqEnd, q, gainPeak) {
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
        gain.gain.linearRampToValueAtTime(gainPeak, now + 0.003);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(audioCtx.destination);
        src.start(now, Math.random() * 0.08, duration + 0.01);
        src.stop(now + duration + 0.02);
    }

    // 공명 톤 유틸 (바디감/물방울/버블)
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
        osc.stop(now + duration + 0.01);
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
                doVibrate(16);
            }
            return;
        }

        try {
            ensureCtx();
            if (!audioCtx) return;

            const now = audioCtx.currentTime;
            const vol = Math.max(0.01, Math.min(1, Number(a.volume) || 0.65));
            const rand = 0.92 + Math.random() * 0.16; // 미세한 랜덤 음높이
            const volRand = 0.88 + Math.random() * 0.22; // 미세한 강약 변화
            const style = a.style || 'thock';

            // 특수 키 배율 (Space: 묵직, Enter: 또렷, Backspace: 가벼움)
            let pitchMul = 1.0;
            let bodyBoost = 1.0;
            if (type === 'key') {
                if (keyName === ' ' || keyName === 'Space') {
                    pitchMul = 0.78;
                    bodyBoost = 1.25;
                } else if (keyName === 'Enter') {
                    pitchMul = 0.88;
                    bodyBoost = 1.3;
                } else if (keyName === 'Backspace') {
                    pitchMul = 1.14;
                    bodyBoost = 0.9;
                }
            }

            if (type === 'tap') {
                // 버튼 클릭은 타건보다 한결 가볍고 깔끔하게
                if (style === 'water') {
                    playTone(now, 0.075, 'sine', 520 * rand, 760 * rand, 0.14 * vol, 0.004);
                    playNoiseBurst(now, 0.018, 'bandpass', 1800 * rand, 900, 1.5, 0.06 * vol);
                } else if (style === 'bubble') {
                    playTone(now, 0.07, 'sine', 340 * rand, 680 * rand, 0.16 * vol, 0.004);
                } else if (style === 'typewriter') {
                    playNoiseBurst(now, 0.028, 'bandpass', 2400 * rand, 1200, 2.0, 0.22 * vol);
                    playTone(now, 0.03, 'triangle', 280 * rand, 110, 0.09 * vol);
                } else if (style === 'paper') {
                    playNoiseBurst(now, 0.045, 'bandpass', 1600 * rand, 900, 1.1, 0.18 * vol);
                } else if (style === 'soft') {
                    playTone(now, 0.05, 'sine', 260 * rand, 95, 0.16 * vol);
                    playNoiseBurst(now, 0.02, 'lowpass', 950 * rand, 400, 0.8, 0.10 * vol);
                } else {
                    // thock (기본)
                    playTone(now, 0.045, 'triangle', 230 * rand, 85, 0.15 * vol);
                    playNoiseBurst(now, 0.022, 'lowpass', 1100 * rand, 420, 1.0, 0.13 * vol);
                }
                return;
            }

            // 타건(key) 사운드
            if (style === 'thock') {
                // 크리미한 도각도각 기계식 키보드
                const p = rand * pitchMul;
                playTone(now, 0.055, 'triangle', 185 * p, 62 * pitchMul, 0.22 * vol * bodyBoost * volRand);
                playNoiseBurst(now, 0.032, 'lowpass', 1250 * p, 380, 1.2, 0.24 * vol * volRand);
                playNoiseBurst(now + 0.006, 0.018, 'bandpass', 2200 * p, 1200, 1.8, 0.08 * vol);
            } else if (style === 'soft') {
                // 따뜻한 우드 / 저자극 톡톡
                const p = rand * pitchMul;
                playTone(now, 0.06, 'sine', 160 * p, 58 * pitchMul, 0.22 * vol * bodyBoost * volRand, 0.004);
                playNoiseBurst(now, 0.028, 'lowpass', 720 * p, 260, 0.9, 0.14 * vol * volRand);
            } else if (style === 'water') {
                // 맑은 물방울
                const p = rand * pitchMul;
                playTone(now, 0.085, 'sine', 420 * p, 780 * p, 0.18 * vol * volRand, 0.005);
                playNoiseBurst(now, 0.022, 'bandpass', 2100 * p, 950, 2.2, 0.07 * vol);
            } else if (style === 'bubble') {
                // 몽글몽글 버블 팝
                const p = rand * pitchMul;
                playTone(now, 0.075, 'sine', 260 * p, 620 * p, 0.22 * vol * bodyBoost * volRand, 0.004);
                playTone(now + 0.012, 0.04, 'triangle', 500 * p, 310 * p, 0.04 * vol);
            } else if (style === 'typewriter') {
                // 빈티지 타자기 (사각 + 찰칵)
                const p = rand * pitchMul;
                playNoiseBurst(now, 0.036, 'bandpass', 2600 * p, 1100, 2.2, 0.30 * vol * volRand);
                playNoiseBurst(now, 0.02, 'highpass', 3200 * p, 1800, 1.0, 0.12 * vol);
                playTone(now, 0.038, 'triangle', 240 * p, 85, 0.14 * vol * bodyBoost);
            } else if (style === 'paper') {
                // 사각사각 종이 / 만년필
                const p = rand * pitchMul;
                playNoiseBurst(now, 0.055, 'bandpass', 1550 * p, 850, 1.15, 0.24 * vol * volRand);
                playTone(now, 0.03, 'sine', 130 * p, 65, 0.06 * vol * bodyBoost);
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
            if (e.repeat) return; // 길게 누를 때 중복 소리 방지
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
                            <option value="thock">크리미한 타건 (도각도각)</option>
                            <option value="soft">부드러운 우드 (저음)</option>
                            <option value="water">맑은 물방울</option>
                            <option value="bubble">몽글한 버블</option>
                            <option value="typewriter">빈티지 타자기</option>
                            <option value="paper">사각사각 만년필</option>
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
        styleEl.value = VALID_STYLES.includes(a.style) ? a.style : 'thock';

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
