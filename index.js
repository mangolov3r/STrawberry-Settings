(function () {
    const STORAGE_KEY = 'strawberry_settings_v1';
    const SFX_BASE_URL = new URL('./sounds/', import.meta.url).href;

    const SOUND_MAP = {
        pebble: 'pebble.mp3',
        wood: 'wood.mp3',
        pencil: 'pencil.mp3',
        waterdrop: 'waterdrop.mp3',
    };
    const VALID_STYLES = ['pebble', 'wood', 'pencil', 'waterdrop'];

    // 음원이 긴 녹음본일 때 타자/클릭 1회당 최대 재생 길이(초)
    const MAX_CLIP_DUR = {
        pebble: { key: 0.14, tap: 0.09 },
        wood: { key: 0.14, tap: 0.09 },
        pencil: { key: 0.16, tap: 0.10 },
        waterdrop: { key: 0.22, tap: 0.14 },
    };

    const defaults = {
        audio: {
            mode: 'asmr', // asmr | vibrate | silent
            keySound: true,
            tapSound: true,
            volume: 0.75,
            style: 'pebble',
        },
    };

    function deepMerge(target, source) {
        const out = Object.assign({}, target);
        if (!source || typeof source !== 'object') return out;
        out.audio = Object.assign({}, target.audio, source.audio || {});
        if (!VALID_STYLES.includes(out.audio.style)) out.audio.style = 'pebble';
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
    let sfxLimiterNode = null;
    let sfxPreloadedAll = false;
    const sfxSampleCache = new Map();
    const sfxLoadingMap = new Map();

    function getAudioCtx() {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        if (!audioCtx) audioCtx = new AC();
        if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
        }
        return audioCtx;
    }

    function getSfxDestination() {
        const ctx = getAudioCtx();
        if (!ctx) return null;
        if (!sfxLimiterNode || sfxLimiterNode.context !== ctx) {
            sfxLimiterNode = ctx.createDynamicsCompressor();
            sfxLimiterNode.threshold.setValueAtTime(-14, ctx.currentTime);
            sfxLimiterNode.knee.setValueAtTime(12, ctx.currentTime);
            sfxLimiterNode.ratio.setValueAtTime(8, ctx.currentTime);
            sfxLimiterNode.attack.setValueAtTime(0.003, ctx.currentTime);
            sfxLimiterNode.release.setValueAtTime(0.12, ctx.currentTime);
            sfxLimiterNode.connect(ctx.destination);
        }
        return sfxLimiterNode;
    }

    // 앞쪽 무음 자동 제거 + RMS 볼륨 평준화
    function analyzeAudioSample(buffer) {
        const data = buffer.getChannelData(0);
        const sr = buffer.sampleRate;
        let firstIdx = -1;
        let lastIdx = data.length - 1;
        let peak = 0;

        for (let i = 0; i < data.length; i++) {
            const a = Math.abs(data[i]);
            if (a > peak) peak = a;
            if (firstIdx < 0 && a > 0.01) firstIdx = i;
            if (a > 0.006) lastIdx = i;
        }
        if (firstIdx < 0) firstIdx = 0;

        const startSec = Math.max(0, firstIdx / sr - 0.004);
        const endSec = Math.min(buffer.duration, lastIdx / sr + 0.04);
        const fullDurSec = Math.max(0.05, endSec - startSec);

        // RMS 계산은 앞쪽 1초 이내 활성 구간만 기준으로 측정
        const rmsEnd = Math.min(lastIdx, firstIdx + sr);
        let sumSq = 0;
        const count = Math.max(1, rmsEnd - firstIdx);
        for (let i = firstIdx; i <= rmsEnd; i++) {
            sumSq += data[i] * data[i];
        }
        const rms = Math.sqrt(sumSq / count) || 0.04;
        const targetRms = 0.095;
        const maxSafeGain = peak > 0 ? 0.9 / peak : 1.4;
        const gainVal = Math.min(1.6, Math.min(maxSafeGain, Math.max(0.2, targetRms / rms)));

        return { buffer, startSec, fullDurSec, gainVal };
    }

    async function loadSfxSample(styleKey) {
        const fileName = SOUND_MAP[styleKey];
        if (!fileName) return null;
        if (sfxSampleCache.has(styleKey)) return sfxSampleCache.get(styleKey);
        if (sfxLoadingMap.has(styleKey)) return sfxLoadingMap.get(styleKey);

        const p = (async () => {
            try {
                const ctx = getAudioCtx();
                if (!ctx) return null;
                const res = await fetch(`${SFX_BASE_URL}${fileName}`);
                if (!res.ok) return null;
                const arr = await res.arrayBuffer();
                const decoded = await ctx.decodeAudioData(arr);
                const analyzed = analyzeAudioSample(decoded);
                sfxSampleCache.set(styleKey, analyzed);
                return analyzed;
            } catch {
                return null;
            } finally {
                sfxLoadingMap.delete(styleKey);
            }
        })();
        sfxLoadingMap.set(styleKey, p);
        return p;
    }

    function playDecodedSample(sample, styleKey, isKey, userVol) {
        const ctx = getAudioCtx();
        if (!sample || !ctx) return;

        const now = ctx.currentTime;
        const limits = MAX_CLIP_DUR[styleKey] || { key: 0.15, tap: 0.1 };
        const maxDur = isKey ? limits.key : limits.tap;
        const playDur = Math.min(sample.fullDurSec, maxDur);

        const src = ctx.createBufferSource();
        src.buffer = sample.buffer;
        // 자연스러운 미세 음높이 변조 (클릭은 살짝 높게)
        src.playbackRate.value = isKey
            ? 0.96 + Math.random() * 0.08
            : 1.06 + Math.random() * 0.04;

        const gain = ctx.createGain();
        const peakGain = sample.gainVal * userVol * (isKey ? 1.0 : 0.78);
        const fadeOutStart = Math.max(0.015, playDur - 0.035);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(peakGain, now + 0.004);
        gain.gain.setValueAtTime(peakGain, now + fadeOutStart);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + playDur);

        src.connect(gain);
        gain.connect(getSfxDestination() || ctx.destination);
        src.start(now, sample.startSec, playDur + 0.01);
        src.stop(now + playDur + 0.02);
    }

    function doVibrate(ms) {
        if (window.STAndroid && window.STAndroid.vibrate) {
            window.STAndroid.vibrate(ms);
        } else if (navigator.vibrate) {
            navigator.vibrate(ms);
        }
    }

    function playFeedback(type = 'tap') {
        const a = settings.audio;
        if (type === 'key' && !a.keySound) return;
        if (type === 'tap' && !a.tapSound) return;
        if (a.mode === 'silent') return;

        if (a.mode === 'vibrate') {
            doVibrate(type === 'key' ? 12 : 16);
            return;
        }

        if (!getAudioCtx()) return;
        if (!sfxPreloadedAll) {
            sfxPreloadedAll = true;
            VALID_STYLES.forEach((k) => loadSfxSample(k));
        }

        const isKey = type === 'key';
        const styleKey = VALID_STYLES.includes(a.style) ? a.style : 'pebble';
        const userVol = Math.max(0.05, Math.min(1.5, Number(a.volume) || 0.75));

        const cached = sfxSampleCache.get(styleKey);
        if (cached) {
            playDecodedSample(cached, styleKey, isKey, userVol);
        } else {
            loadSfxSample(styleKey).then((sample) => {
                if (sample) playDecodedSample(sample, styleKey, isKey, userVol);
            });
        }
    }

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
        play: (type = 'tap') => playFeedback(type),
        toast: (msg) => {
            if (window.toastr && toastr.info) toastr.info(msg, 'STrawberry');
            else console.log('[STrawberry]', msg);
        },
    };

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
        if (!panel) return;

        const extDrawer = document.getElementById('rm_extensions_block');
        const extButton = document.getElementById('extensions-settings-button');
        const extToggle = extButton ? extButton.querySelector('.drawer-toggle') : null;
        const extIsOpen = extDrawer && extDrawer.classList.contains('openDrawer');

        const header = panel.querySelector('.inline-drawer-toggle');
        const content = panel.querySelector('.inline-drawer-content');
        const isPanelOpen = content && content.style.display !== 'none' && content.offsetParent !== null;

        if (!extIsOpen && extToggle) extToggle.click();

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
            ctx.registerSlashCommand('sb-settings', () => { toggleSettingsPanel(); return ''; }, ['strawberry'], '🍓STrawberry Settings 창을 열거나 닫습니다.', true, true);
            ctx.registerSlashCommand('sb-reload', (args, value) => {
                reloadApp(String(value || args || '').trim().toLowerCase() === 'cache');
                return '';
            }, [], 'STrawberry 앱을 새로고침합니다. (/sb-reload cache 시 캐시 삭제 후 새로고침)', true, true);
            ctx.registerSlashCommand('sb-mode', (args, value) => {
                const mode = String(value || args || '').trim().toLowerCase();
                if (!['asmr', 'vibrate', 'silent'].includes(mode)) return '사용법: /sb-mode asmr | vibrate | silent';
                window.STrawberry.setMode(mode);
                return `STrawberry 모드 → ${mode}`;
            }, [], 'STrawberry 오디오/진동 모드를 변경합니다.', true, true);
            ctx.registerSlashCommand('sb-play', (args, value) => {
                window.STrawberry.play(String(value || args || 'tap').trim() === 'key' ? 'key' : 'tap');
                return '';
            }, [], 'STrawberry ASMR 효과음을 재생합니다.', true, true);
        } catch (e) {}
    }

    function bindEvents() {
        if (window.__strawberryAsmrBound) return;
        window.__strawberryAsmrBound = true;

        let lastTypeTs = 0;
        document.addEventListener('input', (e) => {
            const t = e.target;
            if (!t || (t.tagName !== 'INPUT' && t.tagName !== 'TEXTAREA')) return;
            const now = Date.now();
            if (now - lastTypeTs < 45) return;
            lastTypeTs = now;
            playFeedback('key');
        }, { passive: true });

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
                            <option value="pebble">🪨 조약돌 타건 (pebble)</option>
                            <option value="wood">🪵 우드 키보드 (wood)</option>
                            <option value="pencil">✏️ 연필 소리 (pencil)</option>
                            <option value="waterdrop">💧 물방울 (waterdrop)</option>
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

                <div class="st-section" data-module="app">
                    <div class="st-section-title">🔄 앱 관리</div>
                    <div class="st-btn-stack">
                        <button id="sb_app_reload" class="menu_button" type="button">🔄 앱 새로고침</button>
                        <button id="sb_app_reload_cache" class="menu_button" type="button">🧹 캐시 삭제 후 새로고침</button>
                    </div>
                </div>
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
